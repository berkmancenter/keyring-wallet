import { StackScreenProps } from '@react-navigation/stack'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LockoutReason, useAuth } from '../contexts/auth'
import {
  Alert,
  Animated,
  Image,
  SectionList,
  StyleSheet,
  TouchableOpacity,
  TouchableWithoutFeedback,
  useWindowDimensions,
  Vibration,
  View,
} from 'react-native'
import { getBuildNumber, getVersion } from 'react-native-device-info'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialIcons'

import IconButton, { ButtonLocation } from '../components/buttons/IconButton'
import { ThemedText } from '../components/texts/ThemedText'
import { TOKENS, useServices } from '../container-api'
import { defaultAutoLockTime } from '../constants'
import { effectiveDefaultAutoLockMinutes } from '../utils/e2eClocks'
import { AutoLockTime } from '../contexts/activity'
import { KEEP_MESSAGES_DEFAULT, KEEP_MESSAGES_OPTIONS, KeepMessages } from '../modules/chat/retention'
import { isAgentConnectEnabled } from '../modules/connected-agents/agentConnectFlag'
import { DispatchAction } from '../contexts/reducers/store'
import { useStore } from '../contexts/store'
import { useTheme } from '../contexts/theme'
import { useDeveloperMode } from '../hooks/developer-mode'
import { Locales, storeLanguage } from '../localization'
import { useRCardCredential } from '../modules/vrc/hooks/useRCardCredential'
import { formInputFromTemplate } from '../modules/vrc/types/rcard'
import { GenericFn } from '../types/fn'
import { Screens, SettingStackParams, Stacks } from '../types/navigators'
import { SettingIcon, SettingSection } from '../types/settings'
import { testIdWithKey } from '../utils/testable'

type SettingsProps = StackScreenProps<SettingStackParams>

const Settings: React.FC<SettingsProps> = ({ navigation }) => {
  const { t, i18n } = useTranslation()
  const [store, dispatch] = useStore()
  const { lockOutUser } = useAuth()
  const onDevModeTriggered = () => {
    Vibration.vibrate()
    navigation.navigate(Screens.Developer)
  }
  const { incrementDeveloperMenuCounter } = useDeveloperMode(onDevModeTriggered)
  const { template } = useRCardCredential()
  const { SettingsTheme, TextTheme, ColorPalette, Assets, maxFontSizeMultiplier } = useTheme()
  const [
    {
      settings,
      enableTours,
      enablePushNotifications,
      disableContactsInSettings,
      supportedLanguages,
      customAutoLockTimes,
    },
    historyEnabled,
    appUpdate,
  ] = useServices([TOKENS.CONFIG, TOKENS.HISTORY_ENABLED, TOKENS.UTIL_APP_UPDATE])
  // The update installed over the store build, if any (testers' IN-1205, IN-1207): read once when the screen mounts.
  const [updateRelease] = useState(() => {
    try {
      return appUpdate?.()
    } catch {
      return undefined
    }
  })
  // Agent connect's developer switch, read once when the screen mounts (the stacks read it the same way).
  const [agentConnect] = useState(isAgentConnectEnabled)
  const [expandedDropdown, setExpandedDropdown] = useState<'language' | 'autolock' | 'keepmessages' | null>(null)
  const keepMessages: KeepMessages = store.preferences.keepMessages ?? KEEP_MESSAGES_DEFAULT
  // The lock time in force: the person's choice, else the build's default — the
  // same fallback the lock itself uses (contexts/activity). A wallet that never
  // chose has none stored, and this row read "undefined min" (219, iOS).
  const autoLockTime =
    store.preferences.autoLockTime ??
    effectiveDefaultAutoLockMinutes(customAutoLockTimes?.default?.time ?? defaultAutoLockTime)
  const { fontScale } = useWindowDimensions()
  const fontIsGreaterThanCap = fontScale >= maxFontSizeMultiplier
  const defaultIconSize = 24
  const styles = StyleSheet.create({
    container: {
      backgroundColor: ColorPalette.brand.primaryBackground,
      width: '100%',
    },
    section: {
      backgroundColor: SettingsTheme.groupBackground,
      paddingVertical: 24,
      flexGrow: 1,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingBottom: 0,
      marginBottom: -11,
      paddingHorizontal: 25,
    },
    sectionSeparator: {
      marginBottom: 10,
    },
    sectionRow: {
      flexDirection: fontIsGreaterThanCap ? 'column' : 'row',
      alignItems: fontIsGreaterThanCap ? 'flex-start' : 'center',
      justifyContent: 'space-between',
      flexGrow: 1,
      paddingHorizontal: 25,
    },
    itemSeparator: {
      borderBottomWidth: 1,
      borderBottomColor: ColorPalette.brand.primaryBackground,
      marginHorizontal: 25,
    },
    footer: {
      marginVertical: 25,
      alignItems: 'center',
    },
    profileCard: {
      backgroundColor: ColorPalette.brand.secondaryBackground,
      borderRadius: 14,
      marginHorizontal: 16,
      marginTop: 16,
      marginBottom: 20,
      paddingHorizontal: 20,
      paddingVertical: 18,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.08,
      shadowRadius: 6,
      elevation: 3,
    },
    profileCardRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 10,
    },
    profileAvatar: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: ColorPalette.brand.primaryBackground,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    profileAvatarImage: {
      width: 32,
      height: 32,
    },
    profileTextWrap: {
      marginLeft: 12,
      flexShrink: 1,
      minWidth: 0,
    },
  })

  const currentLanguage = i18n.t('Language.code', { context: i18n.language as Locales })

  const settingsSections: SettingSection[] = [
    // DISABLED: Notifications section — no server backend yet
    // {
    //   header: {
    //     icon: { name: 'notifications' },
    //     title: t('Screens.Notifications'),
    //   },
    //   data: [
    //     {
    //       title: t('Screens.Notifications'),
    //       accessibilityLabel: t('Screens.Notifications'),
    //       testID: testIdWithKey('Notifications'),
    //       onPress: () => navigation.getParent()?.navigate(Stacks.NotificationStack, { screen: Screens.Home }),
    //       badge: notifications.length || undefined,
    //     },
    //   ],
    // },
    {
      header: {
        icon: { name: 'settings' },
        title: t('Settings.AppSettings'),
      },
      data: [
        {
          title: t('Global.Biometrics'),
          subtitle: t('Settings.BiometricUnlockSubtitle'),
          accessibilityLabel: t('Global.Biometrics'),
          testID: testIdWithKey('Biometrics'),
          toggle: {
            value: store.preferences.useBiometry,
            onValueChange: () => navigation.navigate(Screens.ToggleBiometry),
            activeColor: '#A349A4',
          },
        },
        {
          title: t('Settings.HardwareAttestation'),
          subtitle: t('Settings.SecureExchangesSubtitle'),
          accessibilityLabel: t('Settings.ToggleHardwareAttestation'),
          testID: testIdWithKey('HardwareAttestation'),
          toggle: {
            value: store.preferences.useHardwareAttestation,
            onValueChange: () => navigation.navigate(Screens.ToggleHardwareAttestation),
            activeColor: '#A349A4',
          },
        },
        {
          title: t('Settings.LocalityConfirmation'),
          subtitle: t('Settings.LocalityConfirmationSubtitle'),
          accessibilityLabel: t('Settings.ToggleLocalityConfirmation'),
          testID: testIdWithKey('LocalityConfirmation'),
          toggle: {
            value: store.preferences.useLocalityConfirmation,
            onValueChange: () => navigation.navigate(Screens.ToggleLocalityConfirmation),
            activeColor: '#A349A4',
          },
        },
        // TODO: Re-add witness toggle — users manage witnessing from the witness connection screen icon section
        // {
        //   title: t('Settings.Witnessing'),
        //   subtitle: t('Settings.WitnessingSubtitle'),
        //   accessibilityLabel: t('Settings.ToggleWitnessing'),
        //   testID: testIdWithKey('Witnessing'),
        //   toggle: {
        //     value: store.preferences.useWitnessing ?? true,
        //     onValueChange: () => {
        //       dispatch({
        //         type: DispatchAction.USE_WITNESSING,
        //         payload: [!(store.preferences.useWitnessing ?? true)],
        //       })
        //     },
        //     activeColor: '#A349A4',
        //   },
        // },
        {
          title: t('Settings.WitnessReporting'),
          subtitle: t('Settings.ReportingSubtitle'),
          accessibilityLabel: t('Settings.ToggleWitnessReporting'),
          testID: testIdWithKey('WitnessReporting'),
          toggle: {
            value: store.witness.enableReporting,
            onValueChange: () => navigation.navigate(Screens.ToggleWitnessReporting),
            activeColor: '#A349A4',
          },
        },
        {
          title: t('Settings.ChangePin'),
          value: undefined,
          accessibilityLabel: t('Settings.ChangePin'),
          testID: testIdWithKey('Change Pin'),
          onPress: () => navigation.navigate(Screens.ChangePIN),
        },
        {
          title: t('Settings.Language'),
          value: currentLanguage,
          accessibilityLabel: t('Settings.Language'),
          testID: testIdWithKey('Language'),
          onPress: () => setExpandedDropdown(expandedDropdown === 'language' ? null : 'language'),
        },
        {
          title: t('Settings.AutoLockTime'),
          value: autoLockTime !== AutoLockTime.Never ? `${autoLockTime} min` : 'Never',
          accessibilityLabel: t('Settings.AutoLockTime'),
          testID: testIdWithKey('Lockout'),
          onPress: () => setExpandedDropdown(expandedDropdown === 'autolock' ? null : 'autolock'),
        },
        {
          title: t('Settings.KeepMessages'),
          value: t(`KeepMessagesOptions.${keepMessages}`),
          accessibilityLabel: t('Settings.KeepMessages'),
          testID: testIdWithKey('KeepMessages'),
          onPress: () => setExpandedDropdown(expandedDropdown === 'keepmessages' ? null : 'keepmessages'),
        },
      ],
    },
    ...(settings || []),
  ]

  // Remove the Contact section from Setting per TOKENS.CONFIG
  if (disableContactsInSettings) {
    settingsSections.shift()
  }

  // The notifications switch, only when the app supplies a push configuration
  // (Keyring does so only in a build that names a push gateway).
  if (enablePushNotifications) {
    settingsSections
      .find((item) => item.header.title === t('Settings.AppSettings'))
      ?.data.push({
        title: t('Settings.Notifications'),
        value: undefined,
        accessibilityLabel: t('Settings.Notifications'),
        testID: testIdWithKey('Notifications'),
        onPress: () => navigation.navigate(Screens.TogglePushNotifications),
      })
  }

  // add optional history menu to settings
  if (historyEnabled) {
    settingsSections
      .find((item) => item.header.title === t('Settings.AppSettings'))
      ?.data.push({
        title: t('Global.History'),
        value: undefined,
        accessibilityLabel: t('Global.History'),
        testID: testIdWithKey('History'),
        onPress: () => navigation.navigate(Screens.HistorySettings),
      })
  }

  if (enableTours) {
    const section = settingsSections.find((item) => item.header.title === t('Settings.AppSettings'))
    if (section) {
      section.data = [
        ...section.data,
        {
          title: t('Settings.AppGuides'),
          accessibilityLabel: t('Settings.AppGuides'),
          testID: testIdWithKey('AppGuides'),
          toggle: {
            value: store.tours.enableTours,
            onValueChange: () => {
              dispatch({
                type: DispatchAction.ENABLE_TOURS,
                payload: [!store.tours.enableTours],
              })
            },
            activeColor: '#A349A4',
          },
        },
      ]
    }
  }

  if (store.preferences.developerModeEnabled) {
    const section = settingsSections.find((item) => item.header.title === t('Settings.AppSettings'))
    if (section) {
      section.data = [
        ...section.data,
        {
          title: t('Settings.Developer'),
          accessibilityLabel: t('Settings.Developer'),
          testID: testIdWithKey('DeveloperOptions'),
          onPress: () => navigation.navigate(Screens.Developer),
        },
        // The mediator is in Developer options: its value is a whole invitation
        // URL, and beside a title here it wrapped over many lines.
        {
          title: t('Settings.Logout'),
          accessibilityLabel: t('Settings.Logout'),
          testID: testIdWithKey('Logout'),
          onPress: () => lockOutUser(LockoutReason.Logout),
        },
      ]
    }
  }

  if (store.preferences.useVerifierCapability) {
    settingsSections.splice(1, 0, {
      header: {
        icon: { name: 'send' },
        title: t('Screens.ProofRequests'),
      },
      data: [
        {
          title: t('Screens.SendProofRequest'),
          accessibilityLabel: t('Screens.ProofRequests'),
          testID: testIdWithKey('ProofRequests'),
          onPress: () =>
            navigation.getParent()?.navigate(Stacks.ProofRequestsStack, {
              screen: Screens.ProofRequests,
            }),
        },
      ],
    })
    if (!store.preferences.disableDataRetentionOption) {
      const section = settingsSections.find((item) => item.header.title === t('Settings.AppSettings'))
      if (section) {
        section.data.splice(3, 0, {
          title: t('Settings.DataRetention'),
          value: store.preferences.useDataRetention ? t('Global.On') : t('Global.Off'),
          accessibilityLabel: t('Settings.DataRetention'),
          testID: testIdWithKey('DataRetention'),
          onPress: () => navigation.navigate(Screens.DataRetention),
        })
      }
    }
  }

  // Always add wallet backup section (not gated behind useVerifierCapability)
  settingsSections.push({
    header: {
      icon: { name: 'backup' },
      title: t('Settings.WalletBackup'),
    },
    data: [
      {
        title: t('Settings.ExportWallet'),
        accessibilityLabel: t('Settings.ExportWallet'),
        testID: testIdWithKey('ExportWallet'),
        onPress: () => navigation.navigate(Screens.ExportWallet),
      },
      {
        title: t('Settings.ImportWallet'),
        accessibilityLabel: t('Settings.ImportWallet'),
        testID: testIdWithKey('ImportWallet'),
        onPress: () => navigation.navigate(Screens.ImportWallet),
      },
    ],
  })

  if (store.preferences.useConnectionInviterCapability) {
    const section = settingsSections.find((item) => item.header.title === store.preferences.walletName)
    if (section) {
      section.data.splice(1, 0, {
        title: t('Settings.ScanMyQR'),
        accessibilityLabel: t('Settings.ScanMyQR'),
        testID: testIdWithKey('ScanMyQR'),
        onPress: () =>
          navigation.getParent()?.navigate(Stacks.ConnectStack, {
            screen: Screens.Scan,
            params: { defaultToConnect: true },
          }),
      })
    }
  }

  // "My VTA" (§7.8, frame 20): the VTA's screens, moved here from the My Agent tab, first in App Settings. Put in after
  // every other row, so the rows placed above by position (Data retention's) keep the places they had.
  if (agentConnect)
    settingsSections
      .find((item) => item.header.title === t('Settings.AppSettings'))
      ?.data.unshift({
        title: t('ConnectedAgents.MyVta'),
        // The helper line (Alberto, 2026-12-02, with agent features leaving Developer options): what My VTA is for.
        subtitle: t('Settings.MyVtaHelper'),
        accessibilityLabel: t('ConnectedAgents.MyVta'),
        testID: testIdWithKey('MyVtaRow'),
        onPress: () => navigation.navigate(Screens.MyVta),
      })

  const SectionHeader: React.FC<{
    icon: SettingIcon
    iconRight?: SettingIcon
    title: string
    titleTestID?: string
  }> = ({ icon, iconRight, title, titleTestID }) =>
    // gate keep behind developer mode
    store.preferences.useConnectionInviterCapability ? (
      <View style={[styles.section, styles.sectionHeader, { justifyContent: iconRight ? 'space-between' : undefined }]}>
        <View style={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
          <Icon
            importantForAccessibility={'no-hide-descendants'}
            accessible={false}
            name={icon.name}
            size={icon.size ?? defaultIconSize}
            style={[{ marginRight: 10, color: SettingsTheme.iconColor }, icon.style]}
          />
          <ThemedText
            variant="headingThree"
            testID={titleTestID}
            numberOfLines={1}
            accessibilityRole={'header'}
            style={{ flexShrink: 1 }}
          >
            {title}
          </ThemedText>
        </View>
        {iconRight && (
          <IconButton
            buttonLocation={ButtonLocation.Right}
            accessibilityLabel={iconRight.accessibilityLabel!}
            testID={iconRight.testID!}
            onPress={iconRight.action!}
            icon={'pencil'}
            iconTintColor={TextTheme.headingThree.color}
          />
        )}
      </View>
    ) : (
      <View style={[styles.section, styles.sectionHeader]}>
        <Icon
          importantForAccessibility={'no-hide-descendants'}
          accessible={false}
          name={icon.name}
          size={24}
          style={{ marginRight: 10, color: SettingsTheme.iconColor }}
        />
        <ThemedText
          maxFontSizeMultiplier={1.8}
          variant="headingThree"
          accessibilityRole={'header'}
          style={{ flexShrink: 1 }}
        >
          {title}
        </ThemedText>
      </View>
    )

  // TODO: Custom GradientToggle replaces native Switch to match Figma design.
  // If toggle still appears as native Switch, clear Metro cache and reload app.
  const GradientToggle: React.FC<{
    value: boolean
    onValueChange: (v: boolean) => void
    testID?: string
  }> = ({ value, onValueChange, testID }) => {
    const animVal = React.useRef(new Animated.Value(value ? 1 : 0)).current

    React.useEffect(() => {
      Animated.timing(animVal, {
        toValue: value ? 1 : 0,
        duration: 200,
        useNativeDriver: false,
      }).start()
    }, [value, animVal])

    const TRACK_W = 52
    const TRACK_H = 28
    const THUMB_SIZE = 20
    const TRACK_PADDING = 4

    const thumbTranslateX = animVal.interpolate({
      inputRange: [0, 1],
      outputRange: [TRACK_PADDING, TRACK_W - THUMB_SIZE - TRACK_PADDING],
    })

    const trackBg = animVal.interpolate({
      inputRange: [0, 1],
      outputRange: ['#AAAAAA', '#622C62'],
    })

    return (
      <TouchableOpacity
        testID={testID}
        activeOpacity={0.8}
        onPress={() => onValueChange(!value)}
        accessibilityRole="switch"
        accessibilityState={{ checked: value }}
      >
        <Animated.View
          style={{
            width: TRACK_W,
            height: TRACK_H,
            borderRadius: TRACK_H / 2,
            backgroundColor: trackBg,
            justifyContent: 'center',
          }}
        >
          <Animated.View
            style={{
              width: THUMB_SIZE,
              height: THUMB_SIZE,
              borderRadius: THUMB_SIZE / 2,
              backgroundColor: '#FFFFFF',
              transform: [{ translateX: thumbTranslateX }],
              shadowColor: '#000',
              shadowOffset: { width: 0, height: 1 },
              shadowOpacity: 0.22,
              shadowRadius: 2.22,
              elevation: 3,
            }}
          />
        </Animated.View>
      </TouchableOpacity>
    )
  }

  const SectionRow: React.FC<{
    title: string
    subtitle?: string
    value?: string
    accessibilityLabel?: string
    testID?: string
    onPress?: GenericFn
    badge?: number
    toggle?: { value: boolean; onValueChange: (v: boolean) => void; activeColor?: string }
    expanded?: boolean
  }> = ({ title, subtitle, value, accessibilityLabel, testID, onPress, badge, toggle, expanded }) => (
    <View style={styles.section}>
      <TouchableOpacity
        accessible={true}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={toggle ? 'switch' : 'button'}
        accessibilityState={toggle ? { checked: toggle.value } : undefined}
        testID={testID}
        style={styles.sectionRow}
        // Toggle rows: the row itself triggers the switch. The parent is an
        // accessibility group (accessible=true), which hides the inner
        // GradientToggle from screen readers and UI automation on iOS.
        onPress={toggle ? () => toggle.onValueChange(!toggle.value) : onPress}
        activeOpacity={toggle ? 1 : 0.2}
      >
        <View style={{ flexShrink: 1, flex: 1, marginRight: 14 }}>
          <ThemedText style={[TextTheme.settingsText, { maxWidth: fontIsGreaterThanCap ? '95%' : '100%' }]}>
            {title}
          </ThemedText>
          {subtitle && (
            <ThemedText
              style={{
                fontSize: 12,
                color: ColorPalette.grayscale.mediumGrey,
                marginTop: 2,
              }}
              numberOfLines={2}
            >
              {subtitle}
            </ThemedText>
          )}
        </View>
        {badge && badge > 0 && (
          <View
            style={{
              backgroundColor: ColorPalette.semantic.error,
              borderRadius: 10,
              minWidth: 20,
              height: 20,
              justifyContent: 'center',
              alignItems: 'center',
              marginRight: 8,
            }}
          >
            <ThemedText style={{ color: 'white', fontSize: 12, fontWeight: 'bold' }}>
              {badge > 99 ? '99+' : badge.toString()}
            </ThemedText>
          </View>
        )}
        {toggle ? (
          <GradientToggle
            testID={testID ? `${testID}-toggle` : undefined}
            value={toggle.value}
            onValueChange={toggle.onValueChange}
          />
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>
            {/* One line, shortened in the middle: a long value must never wrap the row. */}
            {value !== undefined && (
              <ThemedText
                numberOfLines={1}
                ellipsizeMode="middle"
                style={[TextTheme.settingsText, { color: ColorPalette.brand.link, flexShrink: 1 }]}
              >
                {value}
              </ThemedText>
            )}
            {onPress && (
              <Icon
                name={expanded !== undefined ? (expanded ? 'expand-less' : 'expand-more') : 'chevron-right'}
                size={24}
                color={ColorPalette.grayscale.mediumGrey}
                style={{ marginLeft: 4 }}
              />
            )}
          </View>
        )}
      </TouchableOpacity>
    </View>
  )

  const ProfileCard = () => {
    if (!template) {
      return null
    }
    const { firstName, lastName, photo } = formInputFromTemplate(template)
    const name = [firstName, lastName].filter(Boolean).join(' ')

    return (
      <TouchableOpacity
        style={styles.profileCard}
        onPress={() => navigation.navigate(Screens.MyProfiles)}
        accessibilityRole="button"
        accessibilityLabel={t('MyProfiles.Title')}
        testID={testIdWithKey('ProfileCard')}
      >
        <ThemedText variant="headingTwo">{t('Settings.ProfileCardSubtitle')}</ThemedText>
        <View style={styles.profileCardRow}>
          <View style={styles.profileAvatar}>
            {photo ? (
              <Image style={styles.profileAvatarImage} source={{ uri: photo }} />
            ) : (
              <Icon name="account-circle" size={22} color={ColorPalette.grayscale.mediumGrey} />
            )}
          </View>
          <View style={styles.profileTextWrap}>
            <ThemedText numberOfLines={1} style={TextTheme.settingsText}>
              {name}
            </ThemedText>
          </View>
          <View style={{ flex: 1 }} />
          <Icon name="chevron-right" size={22} color={ColorPalette.grayscale.mediumGrey} />
        </View>
      </TouchableOpacity>
    )
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
      <SectionList
        renderItem={({ item: { title, subtitle, value, accessibilityLabel, testID, onPress, badge, toggle } }) => {
          const isLanguageRow = testID === testIdWithKey('Language')
          const isAutoLockRow = testID === testIdWithKey('Lockout')
          const isKeepMessagesRow = testID === testIdWithKey('KeepMessages')
          const isDropdownRow = isLanguageRow || isAutoLockRow || isKeepMessagesRow
          const isExpanded =
            (isLanguageRow && expandedDropdown === 'language') ||
            (isAutoLockRow && expandedDropdown === 'autolock') ||
            (isKeepMessagesRow && expandedDropdown === 'keepmessages')

          return (
            <View>
              <SectionRow
                title={title}
                subtitle={subtitle}
                accessibilityLabel={accessibilityLabel}
                testID={testID ?? 'NoTestIdFound'}
                value={value}
                onPress={onPress}
                badge={badge}
                toggle={toggle}
                expanded={isDropdownRow ? isExpanded : undefined}
              />
              {isLanguageRow && expandedDropdown === 'language' && (
                <View style={{ backgroundColor: SettingsTheme.groupBackground, paddingHorizontal: 25 }}>
                  {(supportedLanguages ?? []).map((lang: Locales) => {
                    const langLabel = i18n.t('Language.code', { context: lang })
                    const isSelected = lang === i18n.language
                    return (
                      <TouchableOpacity
                        key={lang}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 12,
                          paddingHorizontal: 8,
                          borderTopWidth: 1,
                          borderTopColor: ColorPalette.brand.primaryBackground,
                        }}
                        onPress={async () => {
                          await i18n.changeLanguage(lang)
                          await storeLanguage(lang)
                          setExpandedDropdown(null)
                        }}
                      >
                        <ThemedText style={[TextTheme.settingsText, isSelected && { fontWeight: '700' }]}>
                          {langLabel}
                        </ThemedText>
                        {isSelected && <Icon name="check" size={20} color={ColorPalette.brand.primary} />}
                      </TouchableOpacity>
                    )
                  })}
                </View>
              )}
              {isAutoLockRow && expandedDropdown === 'autolock' && (
                <View style={{ backgroundColor: SettingsTheme.groupBackground, paddingHorizontal: 25 }}>
                  {[
                    { id: 'OneHour', label: t('AutoLockTimes.OneHour'), value: AutoLockTime.OneHour },
                    { id: 'FiveMinutes', label: t('AutoLockTimes.FiveMinutes'), value: AutoLockTime.FiveMinutes },
                    { id: 'ThreeMinutes', label: t('AutoLockTimes.ThreeMinutes'), value: AutoLockTime.ThreeMinutes },
                    { id: 'OneMinute', label: t('AutoLockTimes.OneMinute'), value: AutoLockTime.OneMinute },
                    { id: 'Never', label: t('AutoLockTimes.Never'), value: AutoLockTime.Never },
                  ].map((option) => {
                    const isSelected = autoLockTime === option.value
                    return (
                      <TouchableOpacity
                        key={String(option.value)}
                        testID={testIdWithKey(`AutoLockTime${option.id}`)}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 12,
                          paddingHorizontal: 8,
                          borderTopWidth: 1,
                          borderTopColor: ColorPalette.brand.primaryBackground,
                        }}
                        onPress={() => {
                          dispatch({
                            type: DispatchAction.AUTO_LOCK_TIME,
                            payload: [option.value],
                          })
                          setExpandedDropdown(null)
                        }}
                      >
                        <ThemedText style={[TextTheme.settingsText, isSelected && { fontWeight: '700' }]}>
                          {option.label}
                        </ThemedText>
                        {isSelected && <Icon name="check" size={20} color={ColorPalette.brand.primary} />}
                      </TouchableOpacity>
                    )
                  })}
                </View>
              )}
              {isKeepMessagesRow && expandedDropdown === 'keepmessages' && (
                <View style={{ backgroundColor: SettingsTheme.groupBackground, paddingHorizontal: 25 }}>
                  {KEEP_MESSAGES_OPTIONS.map((option) => {
                    const isSelected = keepMessages === option
                    const label = t(`KeepMessagesOptions.${option}`)
                    const choose = () => {
                      dispatch({ type: DispatchAction.KEEP_MESSAGES, payload: [option] })
                      setExpandedDropdown(null)
                    }
                    return (
                      <TouchableOpacity
                        key={option}
                        testID={testIdWithKey(`KeepMessages_${option}`)}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 12,
                          paddingHorizontal: 8,
                          borderTopWidth: 1,
                          borderTopColor: ColorPalette.brand.primaryBackground,
                        }}
                        onPress={() => {
                          // A shorter period deletes messages for good, so it is confirmed first; Forever deletes nothing.
                          if (option === 'forever' || isSelected) return choose()
                          Alert.alert(
                            t('Settings.KeepMessagesConfirmTitle'),
                            t('Settings.KeepMessagesConfirm', { period: label }),
                            [
                              { text: t('Global.Cancel'), style: 'cancel' },
                              { text: t('Settings.KeepMessagesConfirmDelete'), style: 'destructive', onPress: choose },
                            ]
                          )
                        }}
                      >
                        <ThemedText style={[TextTheme.settingsText, isSelected && { fontWeight: '700' }]}>
                          {label}
                        </ThemedText>
                        {isSelected && <Icon name="check" size={20} color={ColorPalette.brand.primary} />}
                      </TouchableOpacity>
                    )
                  })}
                </View>
              )}
            </View>
          )
        }}
        renderSectionHeader={({
          section: {
            header: { title, icon, iconRight, titleTestID },
          },
        }) => <SectionHeader icon={icon} iconRight={iconRight} title={title} titleTestID={titleTestID} />}
        ListHeaderComponent={ProfileCard}
        ItemSeparatorComponent={() => (
          <View style={{ backgroundColor: SettingsTheme.groupBackground }}>
            <View style={styles.itemSeparator}></View>
          </View>
        )}
        SectionSeparatorComponent={() => <View style={styles.sectionSeparator}></View>}
        ListFooterComponent={() => (
          <View style={styles.footer}>
            <TouchableWithoutFeedback
              onPress={incrementDeveloperMenuCounter}
              disabled={store.preferences.developerModeEnabled}
            >
              <View>
                <ThemedText testID={testIdWithKey('Version')}>
                  {`${t('Settings.Version')} ${getVersion()} ${t('Settings.Build')} (${getBuildNumber()})${
                    updateRelease ? ` · ${t('Settings.Update')} ${updateRelease}` : ''
                  }`}
                </ThemedText>
                <Assets.svg.logo style={{ alignSelf: 'center' }} width={150} height={75} />
              </View>
            </TouchableWithoutFeedback>
          </View>
        )}
        sections={settingsSections}
        stickySectionHeadersEnabled={false}
      ></SectionList>
    </SafeAreaView>
  )
}

export default Settings
