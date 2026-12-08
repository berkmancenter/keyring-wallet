import {
  DispatchAction,
  E2EClockRows,
  SafeAreaModal,
  Screens,
  testIdWithKey,
  TOKENS,
  useServices,
  useStore,
  useTheme,
  seedTestContacts,
  clearTestContacts,
  setTspCarriageEnabled,
  setDidCommV2Enabled,
  setV2MediationEnabled,
  setSharedConnectEnabled,
  setSharedConnectInviteEnabled,
  setD63PairingEnabled,
  setOpenIdLinksEnabled,
  setRoomNameWritingEnabled,
  setRoomReadsEnabled,
  setTrustedApproversEnabled,
  setStateVerifiedApproversEnabled,
  setTrustTestStateEnabled,
  isTrustedApproversEnabled,
  isStateVerifiedApproversEnabled,
  isTrustTestStateEnabled,
  holdK0TestGuardianCard,
  holdK0RevokedOmittedCard,
  holdK0RevokedTestCard,
  becomeK0TestWard,
  setStateCardEnabled,
  STATE_CARD_REMOTE_OFF,
  setUpSediDemoAsGuardian,
  setUpSediDemoAsWard,
  turnOffSediDemo,
  SEDI_KERI_REMOTE_OFF,
  setDemoStateHost,
  sediDemoHiddenByKill,
  EnforcementCheckCard,
  vtaAgent,
} from '@bifold/core'
import { RemoteLogger, RemoteLoggerEventTypes } from '@bifold/remote-logs'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  createVtiClientDid,
  resolveVtiMediator,
  vtiClientIdentityFromDid,
  VtiMediatorSession,
  VtaClient,
  GenericRecordsCommunityStore,
  GenericRecordsVettingStore,
  GenericRecordsIdentityStore,
  vtiClientIdentityFromPersona,
  vtiAgent,
} from '@bifold/core'
import { utils } from '@credo-ts/core'
import Config from 'react-native-config'
import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DeviceEventEmitter,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialIcons'

import { configureMessagePickup } from '@/hooks/useBCAgentSetup'
import OtaDeveloperSection from '@/ota/OtaDeveloperSection'
import { setLivePickupEnabled } from '@/utils/livePickup'
import { BCDispatchAction, BCState } from '@/store'
import IASEnvironment from './IASEnvironment'
import RemoteLogWarning from './RemoteLogWarning'
import VtaDiagnosticsRow from './VtaDiagnosticsRow'

/** Which side of the SEDI demo this phone takes: the guardian (the approver, holds the card) or the ward. */
type SediDemoSide = 'guardian' | 'ward'
type SediDemoSideResult = Awaited<ReturnType<typeof setUpSediDemoAsGuardian>>
/** The last set-up's outcome, as the screen shows it; 'failed' is a set-up that threw. */
interface SediDemoOutcome {
  side: SediDemoSide
  result: SediDemoSideResult | 'failed'
  hidden: ReturnType<typeof sediDemoHiddenByKill>
  error?: string
}
/** The result's own line. A 'done' names its side; every other result is the same on either side. */
const sediDemoResultKey = (side: SediDemoSide, result: SediDemoOutcome['result']): string =>
  ({
    done: side === 'guardian' ? 'Developer.SediDemoGuardianDone' : 'Developer.SediDemoWardDone',
    doneSomeHidden: side === 'guardian' ? 'Developer.SediDemoGuardianDone' : 'Developer.SediDemoWardDone',
    remoteOff: 'Developer.SediDemoOff',
    cardNotHeld: 'Developer.SediDemoCardNotHeld',
    wardNotSet: 'Developer.SediDemoWardNotSet',
    cardNotRemoved: 'Developer.SediDemoCardNotRemoved',
    wardNotCleared: 'Developer.SediDemoWardNotCleared',
    failed: 'Developer.SediDemoFailed',
  }[result] ?? 'Developer.SediDemoOff')

const Developer: React.FC = () => {
  const { t } = useTranslation()
  const [store, dispatch] = useStore<BCState>()
  const { SettingsTheme, TextTheme, ColorPalette } = useTheme()
  const [logger] = useServices([TOKENS.UTIL_LOGGER]) as [RemoteLogger]
  const { agent } = useAgent()
  const [environmentModalVisible, setEnvironmentModalVisible] = useState<boolean>(false)
  const [devMode, setDevMode] = useState<boolean>(true)
  const [useVerifierCapability, setUseVerifierCapability] = useState<boolean>(!!store.preferences.useVerifierCapability)
  const [acceptDevCredentials, setAcceptDevCredentials] = useState<boolean>(!!store.preferences.acceptDevCredentials)
  const [useConnectionInviterCapability, setConnectionInviterCapability] = useState(
    !!store.preferences.useConnectionInviterCapability
  )
  const [remoteLoggingWarningModalVisible, setRemoteLoggingWarningModalVisible] = useState(false)
  const [useDevVerifierTemplates, setDevVerifierTemplates] = useState(!!store.preferences.useDevVerifierTemplates)
  const [enableWalletNaming, setEnableWalletNaming] = useState(!!store.preferences.enableWalletNaming)
  const [remoteLoggingEnabled, setRemoteLoggingEnabled] = useState(logger?.remoteLoggingEnabled)
  const [enableShareableLink, setEnableShareableLink] = useState(!!store.preferences.enableShareableLink)
  const [featureRooms, setFeatureRooms] = useState(!!store.preferences.featureRooms)
  const [enableAppToAppPersonFlow, setEnableAppToAppPersonFlow] = useState(!!store.developer.enableAppToAppPersonFlow)
  const [enableTspCarriage, setEnableTspCarriage] = useState(!!store.developer.enableTspCarriage)
  const [enableDidCommV2, setEnableDidCommV2] = useState(!!store.developer.enableDidCommV2)
  const [enableV2Mailbox, setEnableV2Mailbox] = useState(!!store.developer.enableV2Mailbox)
  const [enableLivePickup, setEnableLivePickup] = useState(!!store.developer.enableLivePickup)
  const [enableSharedConnect, setEnableSharedConnect] = useState(!!store.developer.enableSharedConnect)
  const [enableSharedConnectInvite, setEnableSharedConnectInvite] = useState(
    !!store.developer.enableSharedConnectInvite
  )
  const [enableD63Pairing, setEnableD63Pairing] = useState(!!store.developer.enableD63Pairing)
  const [enableOpenIdLinks, setEnableOpenIdLinks] = useState(!!store.developer.enableOpenIdLinks)
  const [enableRoomNameWriting, setEnableRoomNameWriting] = useState(!!store.developer.enableRoomNameWriting)
  const [enableRoomReads, setEnableRoomReads] = useState(!!store.developer.enableRoomReads)
  const [enableTrustedApprovers, setEnableTrustedApprovers] = useState(!!store.developer.enableTrustedApprovers)
  const [enableStateVerifiedApprovers, setEnableStateVerifiedApprovers] = useState(
    !!store.developer.enableStateVerifiedApprovers
  )
  const [enableTrustTestState, setEnableTrustTestState] = useState(!!store.developer.enableTrustTestState)
  const [enableStateCard, setEnableStateCard] = useState(!!store.developer.enableStateCard)
  const [demoStateHostText, setDemoStateHostText] = useState(store.developer.demoStateHost ?? '')
  // Which demo switch is on: one side per phone, or neither. Saved, and handed to bifold at start-up (container-imp).
  const [sediDemoSide, setSediDemoSideShown] = useState<SediDemoSide | ''>(store.developer.sediDemoSide ?? '')
  // The last demo switch turned on, kept ON the screen (not an alert that goes away): which side, its result, and
  // the features a release had turned off AT THAT TAP. Cleared when the switch goes off.
  const [sediDemoOutcome, setSediDemoOutcome] = useState<SediDemoOutcome | null>(null)
  const [isSeedingContacts, setIsSeedingContacts] = useState(false)
  const [isProbingVta, setIsProbingVta] = useState(false)
  // The probe's stages, on screen as well as in the log: a simulator has no
  // logcat and React Native's console output never reaches the unified log, so
  // a run on iOS can only assert what the screen shows.
  const [vtaProbeLog, setVtaProbeLog] = useState<string[]>([])
  // The manager probe: the phone as the manager of ITS OWN VTA (§2.4 B). Two
  // halves, because enrolment sits between them — the phone shows the identity
  // it minted, the VTA's operator admits it, then the phone connects.
  const [isProbingManager, setIsProbingManager] = useState(false)
  const [managerProbeLog, setManagerProbeLog] = useState<string[]>([])
  const [isClearingContacts, setIsClearingContacts] = useState(false)
  // Which value's Copy was last tapped, so that button reads "Copied".
  const [copied, setCopied] = useState<'mediator' | 'session'>()
  const navigation = useNavigation()

  const styles = StyleSheet.create({
    container: {
      backgroundColor: ColorPalette.brand.primaryBackground,
      width: '100%',
    },
    section: {
      backgroundColor: SettingsTheme.groupBackground,
      padding: 24,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingBottom: 0,
    },
    sectionSeparator: {
      marginBottom: 10,
    },
    sectionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    rowTitle: {
      ...TextTheme.headingFour,
      flex: 1,
      fontWeight: 'normal',
      flexWrap: 'wrap',
    },
    valueLine: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 10,
    },
    value: {
      ...TextTheme.normal,
      flexShrink: 1,
      marginRight: 16,
      color: ColorPalette.brand.link,
    },
    copy: {
      ...TextTheme.normal,
      fontWeight: 'bold',
      color: ColorPalette.brand.link,
    },
    rowSeparator: {
      borderBottomWidth: 1,
      borderBottomColor: ColorPalette.brand.primaryBackground,
      marginHorizontal: 24,
    },
    logo: {
      height: 64,
      width: '50%',
      marginVertical: 16,
    },
    footer: {
      marginVertical: 25,
      alignItems: 'center',
    },
  })

  const shouldDismissModal = () => {
    setEnvironmentModalVisible(false)
  }

  const SectionHeader = ({ icon, title }: { icon: string; title: string }): React.JSX.Element => (
    <View style={[styles.section, styles.sectionHeader]}>
      <Icon name={icon} size={24} style={{ marginRight: 10, color: TextTheme.normal.color }} />
      <Text style={[TextTheme.headingThree, { flexShrink: 1 }]}>{title}</Text>
    </View>
  )

  interface SectionRowProps {
    title: string
    accessibilityLabel?: string
    testID?: string
    children: React.JSX.Element
    showRowSeparator?: boolean
    subContent?: React.JSX.Element
    onPress?: () => void
    /**
     * An action row (an arrow, no switch): the whole row, its words included, takes the tap, not only the arrow
     * (Alberto needed two taps on "Set up the SEDI demo" in 278.16). Never for a switch row: a Switch inside a
     * pressable row could toggle twice.
     */
    wholeRow?: boolean
    /**
     * A plain line under the title saying what the row does: inside the tap target of a wholeRow row; beside a switch
     * row's switch, outside it like the title (so the switch can never toggle twice), and its hint for a screen reader.
     */
    hint?: string
    /**
     * A switch row's state, spoken as the row's value ("on"/"off"): the accessible row hides its Switch from a screen
     * reader and from UI automation on iOS, so without this the row says nothing about which way it is set (the e2e
     * runners read it to tap a switch only when it disagrees with the run; the switches are on by default).
     */
    switchOn?: boolean
    /** A switch row that cannot be changed now (its switch is disabled too): the row takes no tap, and says so. */
    disabled?: boolean
  }
  const SectionRow = ({
    title,
    accessibilityLabel,
    testID,
    onPress,
    children,
    showRowSeparator,
    subContent,
    wholeRow,
    hint,
    switchOn,
    disabled,
  }: SectionRowProps) => (
    <>
      <View style={styles.section}>
        {wholeRow ? (
          <Pressable
            onPress={onPress}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={hint}
            testID={testID}
            style={{ flexDirection: 'row' }}
          >
            {hint ? (
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{title}</Text>
                <Text style={[TextTheme.caption, { marginTop: 4 }]}>{hint}</Text>
              </View>
            ) : (
              <Text style={styles.rowTitle}>{title}</Text>
            )}
            <View style={styles.sectionRow}>{children}</View>
          </Pressable>
        ) : (
          <View style={{ flexDirection: 'row' }}>
            {hint ? (
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{title}</Text>
                <Text style={[TextTheme.caption, { marginTop: 4 }]}>{hint}</Text>
              </View>
            ) : (
              <Text style={styles.rowTitle}>{title}</Text>
            )}
            <Pressable
              onPress={onPress}
              disabled={disabled}
              accessible={true}
              accessibilityLabel={accessibilityLabel}
              accessibilityHint={hint}
              accessibilityState={disabled === undefined ? undefined : { disabled }}
              accessibilityValue={switchOn === undefined ? undefined : { text: switchOn ? 'on' : 'off' }}
              testID={testID}
              style={styles.sectionRow}
            >
              {children}
            </Pressable>
          </View>
        )}
        {subContent}
      </View>
      {showRowSeparator && (
        <View style={{ backgroundColor: SettingsTheme.groupBackground }}>
          <View style={styles.rowSeparator}></View>
        </View>
      )}
    </>
  )

  const copyValue = (key: 'mediator' | 'session', value: string) => {
    Clipboard.setString(value)
    setCopied(key)
  }

  const toggleSwitch = () => {
    dispatch({
      type: DispatchAction.ENABLE_DEVELOPER_MODE,
      payload: [!devMode],
    })
    setDevMode(!devMode)
  }

  const toggleVerifierCapabilitySwitch = () => {
    // if verifier feature is switched off then also turn off the dev templates
    if (useVerifierCapability) {
      dispatch({
        type: DispatchAction.USE_DEV_VERIFIER_TEMPLATES,
        payload: [false],
      })
      setDevVerifierTemplates(false)
    }
    dispatch({
      type: DispatchAction.USE_VERIFIER_CAPABILITY,
      payload: [!useVerifierCapability],
    })
    setUseVerifierCapability((previousState) => !previousState)
  }

  const toggleAcceptDevCredentialsSwitch = () => {
    dispatch({
      type: DispatchAction.ACCEPT_DEV_CREDENTIALS,
      payload: [!acceptDevCredentials],
    })
    setAcceptDevCredentials((previousState) => !previousState)
  }

  const toggleConnectionInviterCapabilitySwitch = () => {
    dispatch({
      type: DispatchAction.USE_CONNECTION_INVITER_CAPABILITY,
      payload: [!useConnectionInviterCapability],
    })
    setConnectionInviterCapability((previousState) => !previousState)
  }

  const toggleDevVerifierTemplatesSwitch = () => {
    // if we switch on dev templates we can assume the user also
    // wants to enable the verifier capability
    if (!useDevVerifierTemplates) {
      dispatch({
        type: DispatchAction.USE_VERIFIER_CAPABILITY,
        payload: [true],
      })
      setUseVerifierCapability(true)
    }
    dispatch({
      type: DispatchAction.USE_DEV_VERIFIER_TEMPLATES,
      payload: [!useDevVerifierTemplates],
    })
    setDevVerifierTemplates((previousState) => !previousState)
  }

  const toggleWalletNamingSwitch = () => {
    dispatch({
      type: DispatchAction.ENABLE_WALLET_NAMING,
      payload: [!enableWalletNaming],
    })

    setEnableWalletNaming((previousState) => !previousState)
  }

  const toggleRemoteLoggingSwitch = () => {
    if (remoteLoggingEnabled) {
      const remoteLoggingEnabled = false

      DeviceEventEmitter.emit(RemoteLoggerEventTypes.ENABLE_REMOTE_LOGGING, remoteLoggingEnabled)
      setRemoteLoggingEnabled(remoteLoggingEnabled)

      dispatch({
        type: BCDispatchAction.REMOTE_DEBUGGING_STATUS_UPDATE,
        payload: [{ enabled: remoteLoggingEnabled, expireAt: undefined }],
      })

      return
    }

    setRemoteLoggingWarningModalVisible(true)
  }

  const onEnableRemoteLoggingPressed = () => {
    const remoteLoggingEnabled = true
    DeviceEventEmitter.emit(RemoteLoggerEventTypes.ENABLE_REMOTE_LOGGING, remoteLoggingEnabled)
    dispatch({
      type: BCDispatchAction.REMOTE_DEBUGGING_STATUS_UPDATE,
      payload: [{ enabledAt: new Date(), sessionId: logger.sessionId }],
    })
    setRemoteLoggingEnabled(remoteLoggingEnabled)

    setRemoteLoggingWarningModalVisible(false)

    if (store.authentication.didAuthenticate) {
      navigation.navigate(Screens.Home as never)
    }
  }

  const onRemoteLoggingBackPressed = () => {
    setRemoteLoggingWarningModalVisible(false)
  }

  const toggleShareableLinkSwitch = () => {
    dispatch({
      type: DispatchAction.USE_SHAREABLE_LINK,
      payload: [!enableShareableLink],
    })
    setEnableShareableLink((previousState) => !previousState)
  }

  const toggleFeatureRoomsSwitch = () => {
    dispatch({
      type: DispatchAction.FEATURE_ROOMS,
      payload: [!featureRooms],
    })
    setFeatureRooms((previousState) => !previousState)
  }

  const toggleEnableAppToAppPersonFlowSwitch = () => {
    dispatch({
      type: BCDispatchAction.TOGGLE_APP_TO_APP_PERSON_FLOW,
      payload: [!enableAppToAppPersonFlow],
    })
    setEnableAppToAppPersonFlow((previousState) => !previousState)
  }

  const toggleEnableTspCarriageSwitch = () => {
    const next = !enableTspCarriage
    dispatch({
      type: BCDispatchAction.TOGGLE_TSP_CARRIAGE,
      payload: [next],
    })
    // Outbound (sendTrustTaskDocument) reads this flag live, so it takes
    // effect immediately; inbound (setupTrustTasksInbound) only registers
    // the TSP carriage's handler at agent setup, so a restart is needed for
    // the inbound side to pick this up — same restart-to-apply behavior as
    // most of this screen's other developer toggles.
    setTspCarriageEnabled(next)
    setEnableTspCarriage(next)
  }

  const toggleEnableDidCommV2Switch = () => {
    const next = !enableDidCommV2
    dispatch({
      type: BCDispatchAction.TOGGLE_DIDCOMM_V2,
      payload: [next],
    })
    // The agent's `didcommVersions` is fixed at construction, so a restart is
    // needed for the agent to accept and produce v2 envelopes. New invitations
    // are v2 only with the v2 mailbox too (bifold canMintV2Invitation).
    setDidCommV2Enabled(next)
    setV2MediationEnabled(next && enableV2Mailbox)
    setEnableDidCommV2(next)
  }

  const toggleEnableV2MailboxSwitch = () => {
    const next = !enableV2Mailbox
    dispatch({
      type: BCDispatchAction.TOGGLE_V2_MAILBOX,
      payload: [next],
    })
    // Provisioning and the Pickup 4.0 loop start at the next agent start
    // (useBCAgentSetup); minting reads the switch live, and mints v2 only once a
    // v2 mailbox is provisioned.
    setV2MediationEnabled(next && enableDidCommV2)
    setEnableV2Mailbox(next)
  }

  const toggleEnableSharedConnectSwitch = () => {
    const next = !enableSharedConnect
    dispatch({
      type: BCDispatchAction.TOGGLE_SHARED_CONNECT,
      payload: [next],
    })
    // Read live: the next code scanned, pasted or opened is routed by it, no restart.
    setSharedConnectEnabled(next)
    setEnableSharedConnect(next)
  }

  const toggleEnableSharedConnectInviteSwitch = () => {
    const next = !enableSharedConnectInvite
    dispatch({
      type: BCDispatchAction.TOGGLE_SHARED_CONNECT_INVITE,
      payload: [next],
    })
    // Read live: the QR sheet offers "Show a code" from the next time it opens, no restart.
    setSharedConnectInviteEnabled(next)
    setEnableSharedConnectInvite(next)
  }

  const toggleEnableD63PairingSwitch = () => {
    const next = !enableD63Pairing
    dispatch({
      type: BCDispatchAction.TOGGLE_D63_PAIRING,
      payload: [next],
    })
    // Read when the connect screen opens: the next scan uses it, no restart.
    setD63PairingEnabled(next)
    setEnableD63Pairing(next)
  }

  const toggleEnableOpenIdLinksSwitch = () => {
    const next = !enableOpenIdLinks
    dispatch({
      type: BCDispatchAction.TOGGLE_OPENID_LINKS,
      payload: [next],
    })
    // Read when an OpenID link is opened: the next one uses it, no restart.
    setOpenIdLinksEnabled(next)
    setEnableOpenIdLinks(next)
  }

  const toggleEnableRoomNameWritingSwitch = () => {
    const next = !enableRoomNameWriting
    dispatch({
      type: BCDispatchAction.TOGGLE_ROOM_NAME_WRITING,
      payload: [next],
    })
    // Read when a room's own sheet opens: the next one offers a room name, no restart.
    setRoomNameWritingEnabled(next)
    setEnableRoomNameWriting(next)
  }

  const toggleEnableRoomReadsSwitch = () => {
    const next = !enableRoomReads
    dispatch({
      type: BCDispatchAction.TOGGLE_ROOM_READS,
      payload: [next],
    })
    // Read at each render of a room's info and an agent's entry: the next one drawn uses it, no restart.
    setRoomReadsEnabled(next)
    setEnableRoomReads(next)
  }

  const toggleEnableTrustedApproversSwitch = () => {
    const next = !enableTrustedApprovers
    dispatch({
      type: BCDispatchAction.TOGGLE_TRUSTED_APPROVERS,
      payload: [next],
    })
    // Read live: the contact page, My agent and an arriving offer read it from the next render, no restart.
    setTrustedApproversEnabled(next)
    setEnableTrustedApprovers(next)
  }

  const toggleEnableStateVerifiedApproversSwitch = () => {
    const next = !enableStateVerifiedApprovers
    dispatch({
      type: BCDispatchAction.TOGGLE_STATE_VERIFIED_APPROVERS,
      payload: [next],
    })
    // Read live: an arriving Guardian card and Who approves read it at each check, no restart.
    setStateVerifiedApproversEnabled(next)
    setEnableStateVerifiedApprovers(next)
  }

  const toggleEnableTrustTestStateSwitch = () => {
    const next = !enableTrustTestState
    dispatch({
      type: BCDispatchAction.TOGGLE_TRUST_TEST_STATE,
      payload: [next],
    })
    // Read live: the next Guardian check trusts the K0 test root (or stops trusting it), no restart.
    setTrustTestStateEnabled(next)
    setEnableTrustTestState(next)
  }

  const toggleEnableStateCardSwitch = () => {
    const next = !enableStateCard
    dispatch({
      type: BCDispatchAction.TOGGLE_STATE_CARD,
      payload: [next],
    })
    // Read live: Credentials shows or hides the card on its next render, no restart.
    setStateCardEnabled(next)
    setEnableStateCard(next)
  }

  /** The K0 Developer actions: each does nothing (and says so) unless "Trust the test state (K0)" holds. */
  // bifold's K0 actions answer 'done' or 'off'; the revoked-without-its-revocation card (#1045) can also answer
  // 'tooLarge' (over the Guardian card's size cap), which is said as itself, never as "turn on the test state".
  const runTestStateAction = async (
    title: string,
    action: (forAgent: NonNullable<typeof agent>) => Promise<'done' | 'off' | 'tooLarge'>
  ) => {
    if (!agent) {
      Alert.alert('Error', 'Agent not initialized')
      return
    }
    try {
      const result = await action(agent)
      Alert.alert(
        title,
        result === 'done'
          ? 'Done.'
          : result === 'tooLarge'
          ? 'Not done: the card is too large to keep on this phone.'
          : 'Not done: turn on Trust the test state (K0) first.'
      )
    } catch (error) {
      Alert.alert(title, `Not done: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  }

  /** Keep the SEDI demo's switches as saved settings, as their own rows do, and show them. */
  // The four switches a demo side turns on in bifold, saved here so a restart matches what bifold holds. Confirm it's
  // you is not one of them: it is its own switch, set on its own row (Alberto, 278.19), and the demo leaves it alone.
  // The ward's side turns the state card OFF in bifold (the ward holds no card), so it is saved off here too: saving
  // it on would bring it back at the next restart.
  const saveSediDemoSwitches = (on: boolean, side?: SediDemoSide) => {
    const stateCard = on && side !== 'ward'
    for (const [type, value] of [
      [BCDispatchAction.TOGGLE_TRUSTED_APPROVERS, on],
      [BCDispatchAction.TOGGLE_STATE_VERIFIED_APPROVERS, on],
      [BCDispatchAction.TOGGLE_TRUST_TEST_STATE, on],
      [BCDispatchAction.TOGGLE_STATE_CARD, stateCard],
    ] as const)
      dispatch({ type, payload: [value] })
    setEnableTrustedApprovers(on)
    setEnableStateVerifiedApprovers(on)
    setEnableTrustTestState(on)
    setEnableStateCard(stateCard)
  }

  /** The side this phone takes (or none), saved and shown; bifold's own copy is set by the set-up and the turn-off. */
  const saveSediDemoSide = (side: SediDemoSide | '') => {
    dispatch({ type: BCDispatchAction.SET_SEDI_DEMO_SIDE, payload: [side] })
    setSediDemoSideShown(side)
  }

  /**
   * "Guardian demo" / "Ward demo" turned on (switches since 278.19; C1, 11-12, was two arrow rows): bifold sets up one
   * side of the demo, or does nothing at all when a remote off holds. The guardian's phone holds the K0 Guardian card
   * and shows the state card; the ward's phone is the K0 ward, holds no card, and has the state card off. The switches
   * and the side are saved on every result but 'remoteOff': after any other result bifold HAS turned them on, so saving
   * them keeps a restart from differing from what this screen shows. 'remoteOff' saves nothing: the feature is off for
   * this build, and the switch stays off.
   *
   * The result stays on the screen, as one line, until the next side or the switch goes off. Which features a release
   * has turned off is read from bifold at this tap and kept with the result.
   */
  const runSediDemoSetup = async (side: SediDemoSide) => {
    if (!agent) {
      Alert.alert('Error', 'Agent not initialized')
      return
    }
    try {
      const result = await (side === 'guardian' ? setUpSediDemoAsGuardian : setUpSediDemoAsWard)(agent)
      if (result !== 'remoteOff') {
        saveSediDemoSwitches(true, side)
        saveSediDemoSide(side)
      }
      setSediDemoOutcome({ side, result, hidden: result === 'doneSomeHidden' ? sediDemoHiddenByKill(side) : [] })
    } catch (error) {
      setSediDemoOutcome({
        side,
        result: 'failed',
        hidden: [],
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  }

  /** "Turn off the SEDI demo": the five switches off, saved; nothing kept is deleted. */
  /**
   * "Demo state host": handed to bifold, which refuses anything that is not a bare public hostname (optionally with a
   * port) and changes nothing then. Saved only when bifold took it, so a restart applies the same value.
   */
  const saveDemoStateHost = (text?: string) => {
    const value = (text ?? demoStateHostText).trim()
    const result = setDemoStateHost(value === '' ? null : value)
    if (result === 'invalid') {
      Alert.alert(t('Developer.DemoStateHost'), t('Developer.DemoStateHostInvalid'))
      return
    }
    dispatch({ type: BCDispatchAction.SET_DEMO_STATE_HOST, payload: [result === 'cleared' ? '' : value.toLowerCase()] })
  }

  /** "Paste": the clipboard's text into Demo state host, saved at once (bifold still refuses anything not a host). */
  const pasteDemoStateHost = async () => {
    const text = (await Clipboard.getString()).trim()
    // An empty clipboard pastes nothing: it must never clear a host already set.
    if (text === '') return
    setDemoStateHostText(text)
    saveDemoStateHost(text)
  }

  const runSediDemoOff = () => {
    turnOffSediDemo()
    saveSediDemoSwitches(false)
    saveSediDemoSide('')
    setSediDemoOutcome(null)
  }

  /**
   * A demo switch (Alberto, 278.19: switches, not arrow rows). On sets this phone up as that side, in place of the
   * other one if it was on: one side per phone. Off turns the demo off.
   */
  const toggleSediDemoSide = (side: SediDemoSide) => {
    if (sediDemoSide === side) runSediDemoOff()
    else void runSediDemoSetup(side)
  }

  const toggleEnableLivePickupSwitch = () => {
    const next = !enableLivePickup
    dispatch({
      type: BCDispatchAction.TOGGLE_LIVE_PICKUP,
      payload: [next],
    })
    setLivePickupEnabled(next)
    setEnableLivePickup(next)
    // Takes effect at once: pickup restarts in the chosen mode
    // (utils/livePickup.ts, configureMessagePickup).
    if (agent) {
      configureMessagePickup(agent).catch((error) =>
        logger.warn(`Could not restart message pickup after the switch: ${(error as Error)?.message ?? error}`)
      )
    }
  }

  /**
   * Dev probe for the VTA/VTC leg: resolve the mediator a VTI agent advertises,
   * log in, hold the socket, and ask the community for its join manifest. Marks
   * every stage in the log so an e2e run can assert on it.
   *
   * VTI_MEDIATOR_DID and VTI_COMMUNITY_DID come from `app/.env`, like the
   * mediator URLs — the local stack mints new DIDs whenever its tunnels change.
   */
  /**
   * The whole community wire, end to end. A tapped probe applies; the one that
   * runs on its own when this screen opens stops at the manifest. Every apply
   * is a real join request from a throwaway did:peer, left open on the
   * community — which an automatic run did on every e2e reset, and which a
   * community should only ever see from a persona.
   */
  const handleProbeVtaMediator = async (options: { apply?: boolean } = { apply: true }) => {
    if (!agent) {
      Alert.alert('Error', 'Agent not initialized')
      return
    }
    const mediatorDid = Config.VTI_MEDIATOR_DID
    const communityDid = Config.VTI_COMMUNITY_DID
    if (!mediatorDid || !communityDid) {
      Alert.alert('Not configured', 'Set VTI_MEDIATOR_DID and VTI_COMMUNITY_DID in app/.env and rebuild.')
      return
    }

    setIsProbingVta(true)
    setVtaProbeLog([])
    // A DID is most of a screen; the log keeps it whole, the screen keeps its ends.
    const short = (part: string) => (part.length > 44 ? `${part.slice(0, 28)}…${part.slice(-12)}` : part)
    const mark = (...parts: string[]) => {
      // eslint-disable-next-line no-console
      console.log(parts.join(' '))
      setVtaProbeLog((previous) => [...previous, parts.map(short).join(' ')])
    }
    let session: VtiMediatorSession | undefined
    try {
      mark('[VTI-PROBE] resolving mediator', mediatorDid)
      const mediator = await resolveVtiMediator(agent, mediatorDid)
      mark('[VTI-PROBE] mediator endpoints', mediator.authEndpoint, mediator.wsEndpoint)

      const ourDid = await createVtiClientDid(agent, mediator)
      mark('[VTI-PROBE] our did', ourDid as string)

      const identity = await vtiClientIdentityFromDid(agent, ourDid as string)
      // One socket, several legs: each leg installs its own listener rather
      // than opening a second session the community would see as a new member.
      let onVtiMessage: ((plaintext: { type?: string; body?: unknown }) => void) | undefined
      const reply = new Promise<{ type?: string; body?: unknown }>((resolve) => {
        onVtiMessage = resolve
      })
      session = new VtiMediatorSession(agent, identity, mediator, {
        // eslint-disable-next-line no-console
        onError: (error: Error) => console.log('[VTI-PROBE] session error', error.message),
        onMessage: (plaintext) => onVtiMessage?.(plaintext),
      })
      await session.start()
      mark('[VTI-PROBE] socket open, live delivery on')

      await session.sendTo(communityDid, {
        id: `urn:uuid:${utils.uuid()}`,
        typ: 'application/didcomm-plain+json',
        type: 'https://trusttasks.org/spec/vtc/join-requests/manifest/0.2',
        from: ourDid as string,
        to: [communityDid],
        created_time: Math.floor(Date.now() / 1000),
        expires_time: Math.floor(Date.now() / 1000) + 300,
        // The VTC reads the body as a whole Trust Task document, where a VTA
        // takes a bare payload — measured in tsp-reference/ref-20.
        body: {
          id: `urn:uuid:${utils.uuid()}`,
          type: 'https://trusttasks.org/spec/vtc/join-requests/manifest/0.2',
          payload: {},
          issuer: ourDid as string,
          recipient: communityDid,
          issuedAt: new Date().toISOString(),
        },
      })
      mark('[VTI-PROBE] manifest request forwarded to', communityDid)

      // The manifest comes back through the mediator on the same socket. A
      // reply that never arrives is a result too, so this is a race with a
      // deadline rather than an open-ended wait.
      const answer = await Promise.race([
        reply,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 30000)),
      ])
      if (answer) {
        // A manifest's payload carries the community's join criteria — the
        // thing a join screen has to render.
        const criteria = (answer.body as { payload?: { criteria?: { description?: string }[] } } | undefined)?.payload
          ?.criteria
        mark(
          '[VTI-PROBE] manifest received',
          String(answer.type),
          Array.isArray(criteria) ? `${criteria.length} criterion(a)` : 'no criteria listed'
        )
        for (const criterion of criteria ?? []) {
          mark('[VTI-PROBE] criterion:', String(criterion.description ?? 'unnamed'))
        }

        if (!options.apply) {
          mark('[VTI-PROBE] manifest only — not applying (tap the probe to apply)')
          return
        }

        // Apply. With no credentials in hand the honest presentation is an
        // empty one: the community should answer `requestMore` naming what it
        // still needs, which is the verdict ref-20 measured from Node.
        const manifestPayload = (answer.body as { payload?: { requirementsDigest?: string } } | undefined)?.payload
        const submitType = 'https://trusttasks.org/spec/vtc/join-requests/submit/0.2'
        let resolveVerdict: ((plaintext: { type?: string; body?: unknown }) => void) | undefined
        const verdictReply = new Promise<{ type?: string; body?: unknown }>((resolve) => {
          resolveVerdict = resolve
        })
        onVtiMessage = (plaintext) => resolveVerdict?.(plaintext)
        await session.sendTo(communityDid, {
          id: `urn:uuid:${utils.uuid()}`,
          typ: 'application/didcomm-plain+json',
          type: submitType,
          from: ourDid as string,
          to: [communityDid],
          created_time: Math.floor(Date.now() / 1000),
          expires_time: Math.floor(Date.now() / 1000) + 300,
          body: {
            id: `urn:uuid:${utils.uuid()}`,
            type: submitType,
            issuer: ourDid as string,
            recipient: communityDid,
            issuedAt: new Date().toISOString(),
            payload: {
              vp: {
                '@context': ['https://www.w3.org/ns/credentials/v2'],
                type: ['VerifiablePresentation'],
                holder: ourDid as string,
                verifiableCredential: [],
              },
              registryConsent: false,
              extensions: manifestPayload?.requirementsDigest
                ? { requirementsDigest: manifestPayload.requirementsDigest }
                : {},
            },
          },
        })
        mark('[VTI-PROBE] join request submitted')

        const verdictAnswer = await Promise.race([
          verdictReply,
          new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 30000)),
        ])
        // A verdict is `{ effect, with: { needs } }`: the effect says what the
        // community decided, `needs` names what it is still waiting for.
        const payload = (
          verdictAnswer?.body as
            | { payload?: { requestId?: string; verdict?: { effect?: string; with?: { needs?: string[] } } } }
            | undefined
        )?.payload
        if (payload?.verdict) {
          mark(
            '[VTI-PROBE] verdict',
            String(payload.verdict.effect ?? 'unstated'),
            `needs: ${(payload.verdict.with?.needs ?? []).join(', ') || 'nothing stated'}`
          )
          mark('[VTI-PROBE] request id', String(payload.requestId ?? 'none'))
          Alert.alert('VTI probe', `Join verdict: ${String(payload.verdict.effect ?? 'unstated')}`)
        } else {
          mark('[VTI-PROBE] no verdict within 30s')
          Alert.alert('VTI probe', 'Join request submitted, but no verdict came back.')
        }
      } else {
        mark('[VTI-PROBE] no manifest within 30s')
        Alert.alert('VTI probe', 'Logged in, socket open, manifest request sent — but nothing came back.')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      mark('[VTI-PROBE] failed', message)
      Alert.alert('VTI probe failed', message)
    } finally {
      await session?.stop()
      setIsProbingVta(false)
    }
  }

  // The app's one session with its VTA (shared with My Agent), so a consent
  // granted for a task started here reaches the client that waits for it.
  const vtaClientFor = (vtaDid: string): VtaClient => {
    if (!agent) throw new Error('Agent not initialized')
    return vtaAgent.client(agent, vtaDid, new GenericRecordsIdentityStore(agent))
  }

  /** Half 1 — mint (or recall) the manager identity and show it, so it can be enrolled. */
  const handleShowManagerIdentity = async () => {
    const vtaDid = Config.VTI_VTA_DID
    if (!vtaDid) {
      Alert.alert('Not configured', 'Set VTI_VTA_DID in app/.env and rebuild.')
      return
    }
    const short = (part: string) => (part.length > 44 ? `${part.slice(0, 28)}…${part.slice(-12)}` : part)
    const mark = (...parts: string[]) => {
      // eslint-disable-next-line no-console
      console.log(parts.join(' '))
      setManagerProbeLog((previous) => [...previous, parts.map(short).join(' ')])
    }
    setManagerProbeLog([])
    try {
      const did = await vtaClientFor(vtaDid).ensureManagerIdentity()
      mark('[VTA-PROBE] manager did', did)
      // The whole DID, unshortened, on its own line: the enrolment stand-in reads it off the screen.
      setManagerProbeLog((previous) => [...previous, `MANAGER_DID=${did}`])
    } catch (error) {
      mark('[VTA-PROBE] failed', error instanceof Error ? error.message : String(error))
    }
  }

  /** Half 2 — after enrolment: connect, ask who we are, mint a persona, borrow its key. */
  // A person starting over with a community: drop the persona, the membership
  // and the invitations for it. The VTA keeps the persona's keys; the community
  // keeps its record of the old member. Needed to re-run "I was invited" — a
  // community refuses to invite a current member (VTI-6).
  const handleForgetCommunity = async () => {
    const communityDid = Config.VTI_COMMUNITY_DID
    if (!agent || !communityDid) return
    await new GenericRecordsIdentityStore(agent).forgetPersona(communityDid)
    await new GenericRecordsCommunityStore(agent).forgetCommunity(communityDid)
    await new GenericRecordsVettingStore(agent).forget(communityDid)
    Alert.alert('Forgotten', 'Persona, membership and invitations for the community were dropped.')
  }

  const handleProbeVtaManager = async () => {
    const vtaDid = Config.VTI_VTA_DID
    if (!agent || !vtaDid) {
      Alert.alert('Not configured', 'Set VTI_VTA_DID in app/.env and rebuild.')
      return
    }
    const short = (part: string) => (part.length > 44 ? `${part.slice(0, 28)}…${part.slice(-12)}` : part)
    const mark = (...parts: string[]) => {
      // eslint-disable-next-line no-console
      console.log(parts.join(' '))
      setManagerProbeLog((previous) => [...previous, parts.map(short).join(' ')])
    }
    setIsProbingManager(true)
    try {
      const client = vtaClientFor(vtaDid)
      await client.connect()
      mark('[VTA-PROBE] connected as', client.managerDid ?? '?')

      const me = await client.whoAmI()
      const roles = (me.roles ?? []).join(',') || String(me.role ?? '?')
      const scopes = (me.scopes ?? []).join(',') || '*'
      mark('[VTA-PROBE] whoami', `roles=${roles}`, `scopes=${scopes}`)

      const contexts = await client.listContexts()
      mark('[VTA-PROBE] contexts', String(contexts.length), contexts.map((c) => c.id).join(','))
      const contextId = contexts[0]?.id ?? 'vta'

      // A registered DID-hosting server is the documented path (the server
      // serves the persona's log); a serverless mint is the fallback, and only
      // resolves if something serves the log at that URL.
      const servers = await client.listServers()
      mark('[VTA-PROBE] servers', String(servers.length), servers.map((x) => x.id).join(','))
      const base = Config.VTI_PERSONA_BASE_URL
      const label = `keyring-${Date.now().toString(36)}`
      const persona = await client.mintPersona(
        servers[0] ? { contextId, serverId: servers[0].id, label } : { contextId, didUrl: `${base}/${label}`, label }
      )
      mark('[VTA-PROBE] persona minted', persona.did)
      mark('[VTA-PROBE] persona keys', `signing=${persona.signingKeyId}`, `ka=${persona.kaKeyId}`)

      // Under an approval policy the VTA holds this until an approver consents;
      // the controller's state says so while the wait is on.
      const unsub = vtaAgent.subscribe(() => {
        const waiting = vtaAgent.getState().awaitingConsentFor
        if (waiting) mark('[VTA-PROBE] consent required', waiting.replace('https://trusttasks.org/spec/', ''))
      })
      let borrowed
      try {
        borrowed = await client.borrowKey(persona.kaKeyId)
      } finally {
        unsub()
      }
      mark('[VTA-PROBE] key borrowed', borrowed.curve, `kms=${borrowed.keyId}`)

      // The community leg, wearing the persona: the phone seals with the key it
      // just borrowed, and the community sees a VTA-hosted did:webvh as the
      // applicant — the B shape end to end.
      const communityDid = Config.VTI_COMMUNITY_DID
      const mediatorDid = Config.VTI_MEDIATOR_DID
      if (communityDid && mediatorDid) {
        const identity = await vtiClientIdentityFromPersona(agent, persona.did, borrowed.keyId)
        await vtiAgent.connect(agent, mediatorDid, { identity })
        mark('[VTA-PROBE] community session as persona', vtiAgent.getState().did ?? '?')
        const manifest = await vtiAgent.fetchManifest(communityDid)
        mark('[VTA-PROBE] manifest as persona', `${manifest.criteria.length} criteria`)
      }
      Alert.alert('VTA probe', `Manager session up; persona ${short(persona.did)}; key borrowed.`)
    } catch (error) {
      mark('[VTA-PROBE] failed', error instanceof Error ? error.message : String(error))
      Alert.alert('VTA probe failed', error instanceof Error ? error.message : String(error))
    } finally {
      setIsProbingManager(false)
    }
  }

  // Dev convenience: with VTI_PROBE_ON_START=1 baked in, the probe runs as soon
  // as this screen mounts. Driving a button through Appium costs an onboarding
  // lap per iteration; the transport it exercises is the same either way.
  const autoProbed = useRef(false)
  useEffect(() => {
    // Development builds only: a release build never probes on its own.
    if (!__DEV__ || Config.VTI_PROBE_ON_START !== '1' || autoProbed.current || !agent) return
    autoProbed.current = true
    void handleProbeVtaMediator({ apply: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent])

  const handleSeedTestContacts = async () => {
    if (!agent) {
      Alert.alert('Error', 'Agent not initialized')
      return
    }

    setIsSeedingContacts(true)
    try {
      const count = await seedTestContacts(agent)
      Alert.alert('Success', `Seeded ${count} test contacts. Navigate to Contacts to view them.`)
    } catch (error) {
      Alert.alert('Error', `Failed to seed test contacts: ${error instanceof Error ? error.message : 'Unknown error'}`)
    } finally {
      setIsSeedingContacts(false)
    }
  }

  const handleClearTestContacts = async () => {
    if (!agent) {
      Alert.alert('Error', 'Agent not initialized')
      return
    }

    Alert.alert('Clear Test Contacts', 'Are you sure you want to clear all test contacts?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          setIsClearingContacts(true)
          try {
            const count = await clearTestContacts(agent)
            Alert.alert('Success', `Cleared ${count} test contacts`)
          } catch (error) {
            Alert.alert(
              'Error',
              `Failed to clear test contacts: ${error instanceof Error ? error.message : 'Unknown error'}`
            )
          } finally {
            setIsClearingContacts(false)
          }
        },
      },
    ])
  }

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom', 'left', 'right']}>
      <SafeAreaModal
        visible={remoteLoggingWarningModalVisible}
        transparent={false}
        animationType={'fade'}
        onRequestClose={() => {
          return
        }}
      >
        <RemoteLogWarning onBackPressed={onRemoteLoggingBackPressed} onEnablePressed={onEnableRemoteLoggingPressed} />
      </SafeAreaModal>
      <SafeAreaModal
        visible={environmentModalVisible}
        transparent={false}
        animationType={'slide'}
        onRequestClose={() => {
          return
        }}
      >
        <IASEnvironment shouldDismissModal={shouldDismissModal} />
      </SafeAreaModal>
      <ScrollView style={styles.container}>
        <SectionRow
          title={t('Developer.DeveloperMode')}
          accessibilityLabel={t('Developer.Toggle')}
          testID={testIdWithKey('ToggleDeveloper')}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={devMode ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleSwitch}
            value={devMode}
          />
        </SectionRow>
        <View style={styles.sectionSeparator}></View>
        <SectionHeader icon={'swap-horiz'} title={'Connection'} />
        <SectionRow
          title={t('Developer.Mediator')}
          accessibilityLabel={t('Developer.Mediator')}
          testID={testIdWithKey('DeveloperMediator')}
          onPress={() => navigation.navigate(Screens.ConfigureMediator as never)}
          showRowSeparator
          subContent={
            // One line, shortened in the middle: the full value is an invitation URL. Copy takes all of it.
            <View style={styles.valueLine}>
              <Text
                testID={testIdWithKey('DeveloperMediatorValue')}
                numberOfLines={1}
                ellipsizeMode="middle"
                style={styles.value}
              >
                {store.preferences.selectedMediator}
              </Text>
              <Pressable
                onPress={() => copyValue('mediator', store.preferences.selectedMediator)}
                accessibilityRole="button"
                accessibilityLabel={t('Developer.CopyValue')}
                testID={testIdWithKey('DeveloperMediatorCopy')}
                hitSlop={8}
              >
                <Text style={styles.copy}>
                  {copied === 'mediator' ? t('Developer.Copied') : t('Developer.CopyValue')}
                </Text>
              </Pressable>
            </View>
          }
        >
          <Icon name={'chevron-right'} size={24} color={TextTheme.normal.color} />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableDidCommV2')}
          accessibilityLabel={t('Developer.EnableDidCommV2')}
          testID={testIdWithKey('ToggleEnableDidCommV2')}
          switchOn={enableDidCommV2}
          showRowSeparator
          // The row itself toggles too: on iOS the accessible row hides the
          // Switch from automation, and a tap on the row did nothing (the
          // Android+iOS DIDComm v2 e2e came back with the flag off, 2026-09-14).
          onPress={toggleEnableDidCommV2Switch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableDidCommV2 ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableDidCommV2Switch}
            value={enableDidCommV2}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableV2Mailbox')}
          accessibilityLabel={t('Developer.EnableV2Mailbox')}
          testID={testIdWithKey('ToggleEnableV2Mailbox')}
          switchOn={enableV2Mailbox}
          showRowSeparator
          // The row toggles too: iOS hides the Switch behind the accessible row
          // from automation (same fix as the DIDComm v2 row, 2026-09-14).
          onPress={toggleEnableV2MailboxSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableV2Mailbox ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableV2MailboxSwitch}
            value={enableV2Mailbox}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableLivePickup')}
          accessibilityLabel={t('Developer.EnableLivePickup')}
          testID={testIdWithKey('ToggleEnableLivePickup')}
          showRowSeparator
          // The row toggles too: iOS hides the Switch behind the accessible row
          // from automation (same fix as the DIDComm v2 row, 2026-09-14).
          onPress={toggleEnableLivePickupSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableLivePickup ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableLivePickupSwitch}
            value={enableLivePickup}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableTspCarriage')}
          accessibilityLabel={t('Developer.EnableTspCarriage')}
          testID={testIdWithKey('ToggleEnableTspCarriage')}
          switchOn={enableTspCarriage}
          showRowSeparator
          // The row toggles too: iOS hides the Switch behind the accessible row
          // from automation (same fix as the DIDComm v2 row, 2026-09-14).
          onPress={toggleEnableTspCarriageSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableTspCarriage ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableTspCarriageSwitch}
            value={enableTspCarriage}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableSharedConnect')}
          accessibilityLabel={t('Developer.EnableSharedConnect')}
          testID={testIdWithKey('ToggleEnableSharedConnect')}
          showRowSeparator
          // The row toggles too: iOS hides the Switch behind the accessible row
          // from automation (same fix as the DIDComm v2 row, 2026-09-14).
          onPress={toggleEnableSharedConnectSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableSharedConnect ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableSharedConnectSwitch}
            value={enableSharedConnect}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableSharedConnectInvite')}
          accessibilityLabel={t('Developer.EnableSharedConnectInvite')}
          testID={testIdWithKey('ToggleEnableSharedConnectInvite')}
          showRowSeparator
          // The row toggles too, as the shared-connect row above (iOS hides the Switch from automation).
          onPress={toggleEnableSharedConnectInviteSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableSharedConnectInvite ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableSharedConnectInviteSwitch}
            value={enableSharedConnectInvite}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableD63Pairing')}
          accessibilityLabel={t('Developer.EnableD63Pairing')}
          testID={testIdWithKey('ToggleEnableD63Pairing')}
          showRowSeparator
          // The row toggles too, as the rows above (iOS hides the Switch from automation).
          onPress={toggleEnableD63PairingSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableD63Pairing ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableD63PairingSwitch}
            value={enableD63Pairing}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableOpenIdLinks')}
          accessibilityLabel={t('Developer.EnableOpenIdLinks')}
          testID={testIdWithKey('ToggleEnableOpenIdLinks')}
          showRowSeparator
          // The row toggles too, as the rows above (iOS hides the Switch from automation).
          onPress={toggleEnableOpenIdLinksSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableOpenIdLinks ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableOpenIdLinksSwitch}
            value={enableOpenIdLinks}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableRoomNameWriting')}
          accessibilityLabel={t('Developer.EnableRoomNameWriting')}
          testID={testIdWithKey('ToggleEnableRoomNameWriting')}
          showRowSeparator
          // The row toggles too, as the rows above (iOS hides the Switch from automation).
          onPress={toggleEnableRoomNameWritingSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableRoomNameWriting ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableRoomNameWritingSwitch}
            value={enableRoomNameWriting}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableRoomReads')}
          accessibilityLabel={t('Developer.EnableRoomReads')}
          testID={testIdWithKey('ToggleEnableRoomReads')}
          showRowSeparator
          // The row toggles too, as the rows above (iOS hides the Switch from automation).
          onPress={toggleEnableRoomReadsSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableRoomReads ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableRoomReadsSwitch}
            value={enableRoomReads}
          />
        </SectionRow>
        {/* The linked agent views (plan §11 Q11) over example data, before any real link exists. */}
        <SectionRow
          title={t('Developer.LinkedAgentsPreview')}
          accessibilityLabel={t('Developer.LinkedAgentsPreview')}
          testID={testIdWithKey('DeveloperLinkedAgentsPreview')}
          showRowSeparator
          wholeRow
          onPress={() => navigation.navigate(Screens.LinkedAgentsPreview as never)}
        >
          <Icon name={'chevron-right'} size={24} color={TextTheme.normal.color} />
        </SectionRow>
        {/* Agent connect, its rooms and HCP were switches here until 2026-12-02: they are on for everyone now
            (container-imp). */}
        <SectionRow
          title={t('Developer.EnableTrustedApprovers')}
          accessibilityLabel={t('Developer.EnableTrustedApprovers')}
          testID={testIdWithKey('ToggleEnableTrustedApprovers')}
          // The row toggles too, as the rows above (iOS hides the Switch from automation).
          onPress={toggleEnableTrustedApproversSwitch}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableTrustedApprovers ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableTrustedApproversSwitch}
            value={enableTrustedApprovers}
          />
        </SectionRow>
        {/* Each row below shows only while the switches above it hold (remote offs included), read live from bifold,
            never from the saved values; the local state only makes the screen render again on a toggle. */}
        {isTrustedApproversEnabled() && (
          <SectionRow
            title={t('Developer.EnableStateVerifiedApprovers')}
            accessibilityLabel={t('Developer.EnableStateVerifiedApprovers')}
            testID={testIdWithKey('ToggleEnableStateVerifiedApprovers')}
            onPress={toggleEnableStateVerifiedApproversSwitch}
          >
            <Switch
              trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
              thumbColor={enableStateVerifiedApprovers ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
              ios_backgroundColor={ColorPalette.grayscale.lightGrey}
              onValueChange={toggleEnableStateVerifiedApproversSwitch}
              value={enableStateVerifiedApprovers}
            />
          </SectionRow>
        )}
        {isTrustedApproversEnabled() && isStateVerifiedApproversEnabled() && (
          <SectionRow
            title={t('Developer.EnableTrustTestState')}
            accessibilityLabel={t('Developer.EnableTrustTestState')}
            testID={testIdWithKey('ToggleEnableTrustTestState')}
            onPress={toggleEnableTrustTestStateSwitch}
          >
            <Switch
              trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
              thumbColor={enableTrustTestState ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
              ios_backgroundColor={ColorPalette.grayscale.lightGrey}
              onValueChange={toggleEnableTrustTestStateSwitch}
              value={enableTrustTestState}
            />
          </SectionRow>
        )}
        {isTrustTestStateEnabled() && (
          <>
            <SectionRow
              title={t('Developer.HoldK0TestGuardianCard')}
              accessibilityLabel={t('Developer.HoldK0TestGuardianCard')}
              testID={testIdWithKey('HoldK0TestGuardianCard')}
              wholeRow
              onPress={() => runTestStateAction(t('Developer.HoldK0TestGuardianCard'), holdK0TestGuardianCard)}
            >
              <Icon name={'chevron-right'} size={24} color={TextTheme.normal.color} />
            </SectionRow>
            <SectionRow
              title={t('Developer.HoldK0RevokedTestCard')}
              accessibilityLabel={t('Developer.HoldK0RevokedTestCard')}
              testID={testIdWithKey('HoldK0RevokedTestCard')}
              wholeRow
              onPress={() => runTestStateAction(t('Developer.HoldK0RevokedTestCard'), holdK0RevokedTestCard)}
            >
              <Icon name={'chevron-right'} size={24} color={TextTheme.normal.color} />
            </SectionRow>
            <SectionRow
              title={t('Developer.HoldK0RevokedOmittedCard')}
              accessibilityLabel={t('Developer.HoldK0RevokedOmittedCard')}
              testID={testIdWithKey('HoldK0RevokedOmittedCard')}
              wholeRow
              onPress={() => runTestStateAction(t('Developer.HoldK0RevokedOmittedCard'), holdK0RevokedOmittedCard)}
            >
              <Icon name={'chevron-right'} size={24} color={TextTheme.normal.color} />
            </SectionRow>
            <SectionRow
              title={t('Developer.BecomeK0TestWard')}
              accessibilityLabel={t('Developer.BecomeK0TestWard')}
              testID={testIdWithKey('BecomeK0TestWard')}
              wholeRow
              onPress={() => runTestStateAction(t('Developer.BecomeK0TestWard'), becomeK0TestWard)}
            >
              <Icon name={'chevron-right'} size={24} color={TextTheme.normal.color} />
            </SectionRow>
          </>
        )}
        {/* "State card (demo)" needs neither approver switch, so it is not under them; a remote off (its own or the
            SEDI/KERI one) hides the row, since the switch could do nothing. */}
        {!STATE_CARD_REMOTE_OFF.off && !SEDI_KERI_REMOTE_OFF.off && (
          <SectionRow
            title={t('Developer.EnableStateCard')}
            accessibilityLabel={t('Developer.EnableStateCard')}
            testID={testIdWithKey('ToggleEnableStateCard')}
            onPress={toggleEnableStateCardSwitch}
          >
            <Switch
              trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
              thumbColor={enableStateCard ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
              ios_backgroundColor={ColorPalette.grayscale.lightGrey}
              onValueChange={toggleEnableStateCardSwitch}
              value={enableStateCard}
            />
          </SectionRow>
        )}
        {!SEDI_KERI_REMOTE_OFF.off && (
          <>
            <View style={styles.sectionSeparator}></View>
            <SectionHeader icon={'slideshow'} title={t('Developer.Demos')} />
            <View style={{ paddingHorizontal: 25, paddingVertical: 12 }}>
              <Text style={TextTheme.normal}>{t('Developer.SediDemoIntro')}</Text>
            </View>
            {(['guardian', 'ward'] as const).map((side) => {
              const title = t(side === 'guardian' ? 'Developer.SediDemoGuardian' : 'Developer.SediDemoWard')
              const on = sediDemoSide === side
              return (
                <SectionRow
                  key={side}
                  title={title}
                  hint={t(side === 'guardian' ? 'Developer.SediDemoGuardianHint' : 'Developer.SediDemoWardHint')}
                  accessibilityLabel={title}
                  testID={testIdWithKey(side === 'guardian' ? 'SediDemoGuardian' : 'SediDemoWard')}
                  showRowSeparator={side === 'guardian'}
                  onPress={() => toggleSediDemoSide(side)}
                >
                  <Switch
                    trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
                    thumbColor={on ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
                    ios_backgroundColor={ColorPalette.grayscale.lightGrey}
                    onValueChange={() => toggleSediDemoSide(side)}
                    value={on}
                    testID={testIdWithKey(side === 'guardian' ? 'SediDemoGuardianSwitch' : 'SediDemoWardSwitch')}
                  />
                </SectionRow>
              )
            })}
            {/* One line: what this phone now does (Alberto, 278.19: the box said too much). A release that turned a
                feature off adds its own line; where the state is checked from is said under Demo state host. */}
            {sediDemoOutcome && (
              <View
                testID={testIdWithKey('SediDemoResult')}
                accessible={true}
                accessibilityLiveRegion="polite"
                style={{ marginHorizontal: 25, marginVertical: 8 }}
              >
                {[
                  t(sediDemoResultKey(sediDemoOutcome.side, sediDemoOutcome.result), {
                    error: sediDemoOutcome.error,
                  }),
                  ...sediDemoOutcome.hidden.map(() => t('Developer.SediDemoHiddenStateCard')),
                ].map((line, i) => (
                  <Text key={i} style={[TextTheme.normal, i > 0 && { marginTop: 4 }]}>
                    {line}
                  </Text>
                ))}
              </View>
            )}
            {isTrustedApproversEnabled() && isStateVerifiedApproversEnabled() && (
              <View style={{ paddingHorizontal: 25, paddingVertical: 12 }}>
                <Text style={TextTheme.normal}>{t('Developer.DemoStateHost')}</Text>
                <Text style={TextTheme.caption}>{t('Developer.DemoStateHostHint')}</Text>
                <TextInput
                  testID={testIdWithKey('DemoStateHost')}
                  accessibilityLabel={t('Developer.DemoStateHost')}
                  value={demoStateHostText}
                  onChangeText={setDemoStateHostText}
                  onEndEditing={(e) => saveDemoStateHost(e?.nativeEvent?.text)}
                  onSubmitEditing={(e) => saveDemoStateHost(e?.nativeEvent?.text)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="abc-def.trycloudflare.com"
                  // Every colour set here, none left to the system: on an Android phone in dark mode the native
                  // defaults drew the hint (and the typed text) near-white on this screen's light background (278.19).
                  placeholderTextColor={ColorPalette.grayscale.mediumGrey}
                  selectionColor={ColorPalette.brand.primary}
                  cursorColor={ColorPalette.brand.primary}
                  keyboardAppearance="light"
                  style={[
                    TextTheme.normal,
                    {
                      color: TextTheme.normal.color,
                      backgroundColor: ColorPalette.grayscale.white,
                      borderBottomWidth: 1,
                      borderColor: TextTheme.normal.color,
                      paddingVertical: 6,
                      paddingHorizontal: 8,
                    },
                  ]}
                />
                <Pressable
                  onPress={() => void pasteDemoStateHost()}
                  accessibilityRole="button"
                  accessibilityLabel={t('Developer.PasteDemoStateHost')}
                  testID={testIdWithKey('PasteDemoStateHost')}
                  hitSlop={8}
                  style={{ alignSelf: 'flex-start', marginTop: 10, minHeight: 44, justifyContent: 'center' }}
                >
                  <Text style={styles.copy}>{t('Developer.PasteDemoStateHost')}</Text>
                </Pressable>
              </View>
            )}
            {/* The practice request (B7, Alberto 11-12: moved here from Who approves). bifold's card gates itself on
                the trusted-approvers switch and both remote offs; the same read here only keeps the padding away. */}
            {isTrustedApproversEnabled() && (
              <View style={{ paddingHorizontal: 25, paddingVertical: 12 }} testID={testIdWithKey('DevPracticeRequest')}>
                <EnforcementCheckCard />
              </View>
            )}
          </>
        )}
        <View style={styles.sectionSeparator}></View>
        <SectionHeader icon={'bug-report'} title={'Diagnostics'} />
        <SectionRow
          title={'Remote Logging'}
          accessibilityLabel={'Remote Logging'}
          testID={testIdWithKey('ToggleRemoteLoggingSwitch')}
          subContent={
            remoteLoggingEnabled ? (
              <View style={styles.valueLine}>
                <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.rowTitle, { flexShrink: 1 }]}>
                  {`${t('RemoteLogging.SessionID')}: `}
                  <Text style={[styles.rowTitle, { fontWeight: 'bold' }]}>{logger.sessionId.toString()}</Text>
                </Text>
                <Pressable
                  onPress={() => copyValue('session', logger.sessionId.toString())}
                  accessibilityRole="button"
                  accessibilityLabel={t('Developer.CopyValue')}
                  testID={testIdWithKey('RemoteLoggingSessionIdCopy')}
                  hitSlop={8}
                >
                  <Text style={styles.copy}>
                    {copied === 'session' ? t('Developer.Copied') : t('Developer.CopyValue')}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <></>
            )
          }
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={remoteLoggingEnabled ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleRemoteLoggingSwitch}
            value={remoteLoggingEnabled}
          />
        </SectionRow>
        <VtaDiagnosticsRow />
        <View style={styles.sectionSeparator}></View>
        <SectionHeader icon={'build'} title={'Agent tools (test)'} />
        <View style={styles.section}>
          <Pressable
            style={[
              {
                backgroundColor: ColorPalette.brand.primary,
                paddingVertical: 12,
                paddingHorizontal: 20,
                borderRadius: 8,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'row',
                marginBottom: 10,
              },
              isProbingVta && { backgroundColor: ColorPalette.brand.primaryDisabled },
            ]}
            onPress={() => handleProbeVtaMediator({ apply: true })}
            disabled={isProbingVta}
            testID={testIdWithKey('ProbeVtaMediatorButton')}
          >
            {isProbingVta ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '600' }}>
                Probe VTA mediator (sends a join request)
              </Text>
            )}
          </Pressable>
          <Pressable
            style={[
              {
                backgroundColor: ColorPalette.brand.primary,
                paddingVertical: 12,
                paddingHorizontal: 20,
                borderRadius: 8,
                alignItems: 'center',
                marginTop: 12,
              },
            ]}
            onPress={handleShowManagerIdentity}
            testID={testIdWithKey('ShowManagerIdentityButton')}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '600' }}>My VTA: show manager identity</Text>
          </Pressable>
          <Pressable
            style={[
              {
                backgroundColor: ColorPalette.brand.primary,
                paddingVertical: 12,
                paddingHorizontal: 20,
                borderRadius: 8,
                alignItems: 'center',
                marginTop: 12,
              },
            ]}
            onPress={handleForgetCommunity}
            testID={testIdWithKey('ForgetCommunityButton')}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '600' }}>My VTA: forget this community</Text>
          </Pressable>
          <Pressable
            style={[
              {
                backgroundColor: ColorPalette.brand.primary,
                paddingVertical: 12,
                paddingHorizontal: 20,
                borderRadius: 8,
                alignItems: 'center',
                marginTop: 8,
              },
              isProbingManager && { backgroundColor: ColorPalette.brand.primaryDisabled },
            ]}
            onPress={handleProbeVtaManager}
            disabled={isProbingManager}
            testID={testIdWithKey('ProbeVtaManagerButton')}
          >
            {isProbingManager ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '600' }}>
                My VTA: connect and mint a persona
              </Text>
            )}
          </Pressable>
          {managerProbeLog.length > 0 && (
            <Text
              testID={testIdWithKey('VtaManagerProbeLog')}
              accessibilityLabel={managerProbeLog.join('\n')}
              style={{ color: TextTheme.normal.color, fontSize: 12, marginTop: 12 }}
            >
              {managerProbeLog.join('\n')}
            </Text>
          )}
          {vtaProbeLog.length > 0 && (
            <Text
              testID={testIdWithKey('VtaProbeLog')}
              accessibilityLabel={vtaProbeLog.join('\n')}
              style={{ color: TextTheme.normal.color, fontSize: 12, marginTop: 12 }}
            >
              {vtaProbeLog.join('\n')}
            </Text>
          )}
        </View>
        <View style={styles.sectionSeparator}></View>
        <SectionHeader icon={'contacts'} title={'Test data'} />
        <View style={styles.section}>
          <Pressable
            style={[
              {
                backgroundColor: ColorPalette.brand.primary,
                paddingVertical: 12,
                paddingHorizontal: 20,
                borderRadius: 8,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'row',
                marginBottom: 10,
              },
              isSeedingContacts && { backgroundColor: ColorPalette.brand.primaryDisabled },
            ]}
            onPress={handleSeedTestContacts}
            disabled={isSeedingContacts}
            testID={testIdWithKey('SeedTestContactsButton')}
          >
            {isSeedingContacts ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '600' }}>Seed Test Contacts</Text>
            )}
          </Pressable>
        </View>
        <View style={styles.section}>
          <Pressable
            style={[
              {
                backgroundColor: ColorPalette.grayscale.mediumGrey,
                paddingVertical: 12,
                paddingHorizontal: 20,
                borderRadius: 8,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'row',
              },
              isClearingContacts && { backgroundColor: ColorPalette.brand.primaryDisabled },
            ]}
            onPress={handleClearTestContacts}
            disabled={isClearingContacts}
            testID={testIdWithKey('ClearTestContactsButton')}
          >
            {isClearingContacts ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '600' }}>Clear Test Contacts</Text>
            )}
          </Pressable>
        </View>
        <View style={styles.sectionSeparator}></View>
        <SectionHeader icon={'system-update'} title={'Over-the-air updates'} />
        <OtaDeveloperSection />
        <View style={styles.sectionSeparator}></View>
        <SectionHeader icon={'verified-user'} title={'Credentials and verifier'} />
        <SectionRow
          title={t('Verifier.UseVerifierCapability')}
          accessibilityLabel={t('Verifier.Toggle')}
          testID={testIdWithKey('ToggleVerifierCapability')}
          showRowSeparator
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={useVerifierCapability ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleVerifierCapabilitySwitch}
            value={useVerifierCapability}
          />
        </SectionRow>
        <SectionRow
          title={t('Verifier.AcceptDevCredentials')}
          accessibilityLabel={t('Verifier.Toggle')}
          testID={testIdWithKey('ToggleAcceptDevCredentials')}
          showRowSeparator
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={acceptDevCredentials ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleAcceptDevCredentialsSwitch}
            value={acceptDevCredentials}
          />
        </SectionRow>
        <SectionRow
          title={t('Connection.UseConnectionInviterCapability')}
          accessibilityLabel={t('Connection.Toggle')}
          testID={testIdWithKey('ToggleConnectionInviterCapabilitySwitch')}
          showRowSeparator
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={useConnectionInviterCapability ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleConnectionInviterCapabilitySwitch}
            value={useConnectionInviterCapability}
          />
        </SectionRow>
        <SectionRow
          title={t('Verifier.UseDevVerifierTemplates')}
          accessibilityLabel={t('Verifier.ToggleDevTemplates')}
          testID={testIdWithKey('ToggleDevVerifierTemplatesSwitch')}
          showRowSeparator
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={useDevVerifierTemplates ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleDevVerifierTemplatesSwitch}
            value={useDevVerifierTemplates}
          />
        </SectionRow>
        {!store.onboarding.didCreatePIN && (
          <SectionRow
            title={t('NameWallet.EnableWalletNaming')}
            accessibilityLabel={t('NameWallet.ToggleWalletNaming')}
            testID={testIdWithKey('ToggleWalletNamingSwitch')}
            showRowSeparator
          >
            <Switch
              trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
              thumbColor={enableWalletNaming ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
              ios_backgroundColor={ColorPalette.grayscale.lightGrey}
              onValueChange={toggleWalletNamingSwitch}
              value={enableWalletNaming}
            />
          </SectionRow>
        )}
        <SectionRow
          title={t('PasteUrl.UseShareableLink')}
          accessibilityLabel={t('PasteUrl.UseShareableLink')}
          testID={testIdWithKey('ToggleUseShareableLink')}
          showRowSeparator
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableShareableLink ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleShareableLinkSwitch}
            value={enableShareableLink}
            disabled={!store.authentication.didAuthenticate}
          />
        </SectionRow>
        {/* The off switch for rooms, which are on by default: shown in every build, store ones included. */}
        <SectionRow
          title={t('Settings.FeatureRooms')}
          accessibilityLabel={t('Settings.ToggleFeatureRooms')}
          testID={testIdWithKey('ToggleFeatureRooms')}
          showRowSeparator
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={featureRooms ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleFeatureRoomsSwitch}
            value={featureRooms}
          />
        </SectionRow>
        <SectionRow
          title={t('Developer.Environment')}
          accessibilityLabel={t('Developer.Environment')}
          testID={testIdWithKey('environment')}
          showRowSeparator
          onPress={() => {
            setEnvironmentModalVisible(true)
          }}
        >
          <Text style={[TextTheme.headingFour, { fontWeight: 'normal', color: ColorPalette.brand.link }]}>
            {store.developer.environment.name}
          </Text>
        </SectionRow>
        <SectionRow
          title={t('Developer.EnableAppToAppPersonFlow')}
          accessibilityLabel={t('Developer.EnableAppToAppPersonFlow')}
          testID={testIdWithKey('ToggleEnableAppToAppPersonFlow')}
        >
          <Switch
            trackColor={{ false: ColorPalette.grayscale.lightGrey, true: ColorPalette.brand.primaryDisabled }}
            thumbColor={enableAppToAppPersonFlow ? ColorPalette.brand.primary : ColorPalette.grayscale.mediumGrey}
            ios_backgroundColor={ColorPalette.grayscale.lightGrey}
            onValueChange={toggleEnableAppToAppPersonFlowSwitch}
            value={enableAppToAppPersonFlow}
          />
        </SectionRow>
        {/* The clocks in force, for the gate's linkwait rows (bifold E2EClockRows): in a test build only, since a store
            build never sets E2E_CLOCKS. This screen replaces bifold's, so it renders them itself. */}
        <E2EClockRows />
      </ScrollView>
    </SafeAreaView>
  )
}

export default Developer
