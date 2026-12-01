import React, { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  AppState,
  BackHandler,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialIcons'
import { pick, types } from 'react-native-document-picker'
import RNFS from 'react-native-fs'

import { useAgent } from '@bifold/react-hooks'
import { ContainerContext, TOKENS, useServices } from '../container-api'
import { useAnimatedComponents } from '../contexts/animated-components'
import { useTheme } from '../contexts/theme'
import { testIdWithKey } from '../utils/testable'
import {
  importWalletBackup,
  retryWalletPutBack,
  walletImportUnderWay,
  walletWaitsToBePutBack,
  whenWalletImportSettles,
} from '../utils/walletImport'
import { createPickWatcher, IMPORT_PICKER_SLOW_MS } from './importPickerWatch'
import { ThemedText } from '../components/texts/ThemedText'
import Button from '../components/buttons/Button'
import { KeyboardSpace } from '../components/views/KeyboardPaddedView'
import { ButtonType } from '../components/buttons/Button-api'

interface ImportWalletProps {
  navigation: any
}

const exitApp = () => {
  if (Platform.OS === 'android') {
    BackHandler.exitApp()
  }
}

/**
 * Shows an alert now if the app is in front, or as soon as it comes back if it is in the background: on Android an
 * alert raised while the app is in the background is dropped, so an import that ends while the person is away would
 * tell them nothing. Only 'background' waits: iOS is 'inactive' while its own prompts are up, and an alert shows then.
 */
export function whenAppInFront(show: () => void): void {
  if (AppState.currentState !== 'background') return show()
  const sub = AppState.addEventListener('change', (state) => {
    if (state !== 'active') return
    sub.remove()
    show()
  })
}

/**
 * The host's restart of the app's JavaScript (`TOKENS.UTIL_RESTART_APP`), or undefined when it registered none.
 *
 * On Android, `BackHandler.exitApp()` only moves the app to the back: the process and its JavaScript stay alive, and
 * reopening it resumes this screen with no PIN, over an agent that was shut down for the import. Restarting the
 * JavaScript starts the app from its beginning instead: the PIN, then the wallet that is now in place. Without a
 * restart registered, Android leaves as before.
 */
function registeredRestart(container: React.ContextType<typeof ContainerContext>): (() => Promise<void>) | undefined {
  try {
    return container?.resolve(TOKENS.UTIL_RESTART_APP)
  } catch {
    return undefined
  }
}

const ImportWallet: React.FC<ImportWalletProps> = () => {
  const { t } = useTranslation()
  const { agent } = useAgent()
  const [logger, pickupLifecycle] = useServices([TOKENS.UTIL_LOGGER, TOKENS.UTIL_MESSAGE_PICKUP])
  const container = useContext(ContainerContext)
  const restartApp = useMemo(() => registeredRestart(container), [container])
  const { ColorPalette, TextTheme, Inputs, Assets, Spacing } = useTheme()
  const [password, setPassword] = useState('')
  const [selectedFile, setSelectedFile] = useState<string>('')
  const [isImporting, setIsImporting] = useState(false)
  const { ButtonLoading } = useAnimatedComponents()
  // One confirmation and one import at a time: a second press of Import while the first is being asked about, or is
  // running, does nothing. (State would be read a render late; a ref is read at the press.)
  const busy = useRef({ asking: false, importing: false })
  // Opened while an import this screen did not start is still running (the screen was left and come back to): it
  // shows as importing, with nothing to press, until that import has returned. Its alert is the first screen's.
  useEffect(() => {
    if (!walletImportUnderWay()) return
    let shown = true
    setIsImporting(true)
    whenWalletImportSettles().then(() => {
      if (shown && !busy.current.importing) setIsImporting(false)
    })
    return () => {
      shown = false
    }
  }, [])
  // While an import runs, Android's back button does not leave the screen.
  useEffect(() => {
    if (!isImporting) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => sub?.remove()
  }, [isImporting])
  // IN-537: if the picker hasn't settled in IMPORT_PICKER_SLOW_MS, say what to do
  // instead of staying silent (see importPickerWatch.ts).
  const [pickerSlow, setPickerSlow] = useState(false)
  const [pickWatcher] = useState(() =>
    createPickWatcher(IMPORT_PICKER_SLOW_MS, setPickerSlow, (ms) =>
      logger.warn(`ImportWallet: the file picker had not settled ${ms} ms after the tap`)
    )
  )
  useEffect(() => () => pickWatcher.dispose(), [pickWatcher])

  const styles = StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: ColorPalette.brand.primaryBackground,
    },
    scrollContent: {
      padding: 20,
    },
    iconContainer: {
      alignItems: 'center',
      marginBottom: Spacing.xl,
    },
    description: {
      marginBottom: Spacing.lg,
    },
    fieldLabel: {
      ...TextTheme.bold,
      marginBottom: Spacing.xs,
      marginTop: Spacing.md,
    },
    textInput: {
      ...Inputs.textInput,
    },
    fileSelector: {
      ...Inputs.textInput,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    fileSelectorText: {
      flex: 1,
      fontSize: 16,
      color: ColorPalette.grayscale.darkGrey,
    },
    fileSelectorPlaceholder: {
      color: ColorPalette.grayscale.mediumGrey,
    },
    fileHelp: {
      ...TextTheme.caption,
      color: ColorPalette.grayscale.mediumGrey,
      marginTop: Spacing.xs,
    },
    buttonContainer: {
      marginTop: Spacing.xl,
    },
    warningCard: {
      backgroundColor: ColorPalette.notification.error,
      borderWidth: 1,
      borderColor: ColorPalette.notification.errorBorder,
      borderRadius: 8,
      padding: Spacing.md,
      marginTop: Spacing.lg,
      flexDirection: 'row',
      alignItems: 'flex-start',
    },
    infoCard: {
      backgroundColor: ColorPalette.notification.info,
      borderWidth: 1,
      borderColor: ColorPalette.notification.infoBorder,
      borderRadius: 8,
      padding: Spacing.md,
      marginTop: Spacing.lg,
      flexDirection: 'row',
      alignItems: 'flex-start',
    },
    cardIcon: {
      marginRight: Spacing.sm,
      marginTop: 2,
    },
    cardText: {
      flex: 1,
    },
  })

  const handleSelectFile = async () => {
    // Picking files replaces the folder a running import reads its backup from: not while one runs.
    if (busy.current.importing || walletImportUnderWay()) return
    const { isCurrent, settle } = pickWatcher.start()

    try {
      const result = await pick({
        type: [types.allFiles],
        allowMultiSelection: true,
        copyTo: 'cachesDirectory',
      })

      if (!isCurrent()) return
      settle()

      if (result && result.length > 0) {
        const mainDbFile = result.find((f) => {
          const name = f.name || ''
          return name.endsWith('.db') && !name.endsWith('.db-shm') && !name.endsWith('.db-wal')
        })

        if (!mainDbFile) {
          Alert.alert(
            String(t('Settings.ImportWalletInvalidFileTitle')),
            String(t('Settings.ImportWalletInvalidFile')),
            [{ text: String(t('Settings.WalletBackupOK')) }]
          )
          return
        }

        const importDir = `${RNFS.CachesDirectoryPath}/wallet-import`
        const dbFileName = mainDbFile.name || 'wallet.db'
        const targetDbPath = `${importDir}/${dbFileName}`

        if (await RNFS.exists(importDir)) {
          await RNFS.unlink(importDir)
        }
        await RNFS.mkdir(importDir)

        for (const file of result) {
          let sourcePath = file.fileCopyUri || file.uri
          if (sourcePath.startsWith('file://')) {
            sourcePath = decodeURIComponent(sourcePath.replace('file://', ''))
          }

          const fileName = file.name || ''
          const targetPath = `${importDir}/${fileName}`
          await RNFS.copyFile(sourcePath, targetPath)
        }

        if (result.length === 1) {
          Alert.alert(String(t('Settings.ImportWalletWalMissingTitle')), String(t('Settings.ImportWalletWalMissing')), [
            { text: String(t('Global.Cancel')), style: 'cancel' },
            { text: String(t('Settings.ImportWalletContinueAnyway')), onPress: () => setSelectedFile(targetDbPath) },
          ])
          return
        }

        setSelectedFile(targetDbPath)
      }
    } catch (err: any) {
      if (!isCurrent()) return
      settle()
      if (err?.code !== 'DOCUMENT_PICKER_CANCELED') {
        // eslint-disable-next-line no-console
        console.error('Document picker error:', err)
        Alert.alert(String(t('Settings.ImportWalletPickErrorTitle')), String(t('Settings.ImportWalletPickError')), [
          { text: String(t('Settings.WalletBackupOK')) },
        ])
      }
    }
  }

  const confirmImport = async () => {
    if (busy.current.asking || busy.current.importing || walletImportUnderWay()) return
    busy.current.asking = true
    const answered = () => {
      busy.current.asking = false
    }
    Alert.alert(
      String(t('Settings.ImportWalletConfirmTitle')),
      String(t('Settings.ImportWalletConfirmMessage')),
      [
        { text: String(t('Global.Cancel')), style: 'cancel', onPress: answered },
        {
          text: String(t('Settings.ImportWalletConfirm')),
          style: 'destructive',
          onPress: () => {
            answered()
            return performImport()
          },
        },
      ],
      { onDismiss: answered }
    )
  }

  const performImport = async () => {
    if (busy.current.importing) return
    busy.current.importing = true
    try {
      await runImport()
    } finally {
      busy.current.importing = false
    }
  }

  const runImport = async () => {
    if (!password || password.length === 0) {
      Alert.alert(String(t('Error.Problem')), String(t('Settings.ImportWalletPasswordPlaceholder')))
      return
    }

    if (!selectedFile) {
      Alert.alert(String(t('Error.Problem')), String(t('Settings.ImportWalletSelectFile')))
      return
    }

    if (!agent) {
      Alert.alert(String(t('Error.Problem')), String(t('Settings.WalletBackupAgentUnavailable')))
      return
    }

    if (!agent.isInitialized) {
      Alert.alert(String(t('Error.Problem')), String(t('Settings.WalletBackupAgentInitializing')))
      return
    }

    Keyboard.dismiss()
    setIsImporting(true)

    // What an import's error is in the person's words; anything else is shown as it came.
    const wordsFor = (error: unknown): string => {
      const message = (error as Error)?.message || String(t('Settings.ImportWalletError'))
      if (message.includes('wallet already exists') || message.includes('WalletDuplicateError'))
        return String(t('Settings.ImportWalletErrorExists'))
      if (message.includes('database path was not found') || message.includes('WalletNotFoundError'))
        return String(t('Settings.ImportWalletErrorNotFound'))
      if (message.includes('invalid key') || message.includes('WalletInvalidKeyError'))
        return String(t('Settings.ImportWalletErrorBadPassword'))
      if (message.includes('Permission denied') || message.includes('EACCES'))
        return String(t('Settings.ImportWalletErrorNoAccess'))
      if (message.includes('no such table')) return String(t('Settings.ImportWalletErrorIncomplete'))
      return message
    }
    // Joined here rather than interpolated: the error text can be anything, and
    // i18next escapes interpolated values by default.
    const restartMsg = String(
      t(Platform.OS === 'ios' ? 'Settings.WalletBackupRestartIos' : 'Settings.WalletBackupRestartAndroid')
    )
    // Once the wallet's store has been replaced or put back, the agent behind this screen is shut down and the app has
    // to be started again. Android restarts its JavaScript where the host can (the PIN screen comes next), and leaves
    // otherwise, or if the restart fails. iOS keeps its words ("swipe this app closed … and reopen it"): the same
    // message stays in front of the app until the person closes it. Nothing is used over an agent that is not running.
    const leave = () => {
      if (!restartApp) return exitApp()
      restartApp().catch(() => exitApp())
    }
    const untilRestart = (title: string, message: string) => {
      const show = () =>
        Alert.alert(
          title,
          message,
          [
            {
              text: String(t('Settings.WalletBackupOK')),
              onPress: () => (Platform.OS === 'android' ? leave() : show()),
            },
          ],
          { cancelable: false }
        )
      whenAppInFront(show)
    }
    // The wallet is not in place: only its copy is, and its key lives in this run of the app. So no restart is asked
    // here; the one thing offered is to try putting it back again, and the alert comes back for as long as that fails.
    const untilPutBack = (error: unknown, putBackError: unknown) =>
      whenAppInFront(() => untilPutBackNow(error, putBackError))
    const untilPutBackNow = (error: unknown, putBackError: unknown) =>
      Alert.alert(
        String(t('Error.Problem')),
        `${wordsFor(error)}\n\n${wordsFor(putBackError)}`,
        [
          {
            text: String(t('Global.TryAgain')),
            onPress: () => {
              retryWalletPutBack().then(
                (again) => {
                  if (again.result === 'failedAndNotPutBack') untilPutBack(again.error, again.putBackError)
                  else untilRestart(String(t('Error.Problem')), `${wordsFor(error)}\n\n${restartMsg}`)
                },
                (thrown) => untilPutBack(error, thrown)
              )
            },
          },
        ],
        { cancelable: false }
      )

    try {
      // The current store is set aside first and put back if the import fails (utils/walletImport.ts): a wrong backup
      // password or a file that is not a backup leaves the wallet as it was.
      const outcome = await importWalletBackup(
        {
          store: agent.modules.askar,
          randomBytes: (length) => agent.kms.randomBytes({ length }),
          shutdown: () => agent.shutdown(),
          stopPickup: () =>
            pickupLifecycle.onWalletReplace
              ? pickupLifecycle.onWalletReplace(agent)
              : pickupLifecycle.onBackground(agent),
        },
        { path: selectedFile, password }
      )
      switch (outcome.result) {
        case 'imported':
          untilRestart(
            String(t('Global.Success')),
            Platform.OS === 'ios'
              ? String(t('Settings.ImportWalletImportedIos'))
              : String(t('Settings.ImportWalletImportedAndroid'))
          )
          break
        case 'alreadyUnderWay':
          // Another import is running in this run of the app; its own alert says what it came to.
          break
        case 'notStarted':
          // Nothing was touched and the wallet is still open: no restart.
          agent.config.logger.warn(`ImportWallet: not started: ${(outcome.error as Error)?.name}`)
          whenAppInFront(() => Alert.alert(String(t('Error.Problem')), wordsFor(outcome.error)))
          break
        case 'failedAndPutBack':
          agent.config.logger.warn(`ImportWallet: failed, the wallet is as it was: ${(outcome.error as Error)?.name}`)
          untilRestart(String(t('Error.Problem')), `${wordsFor(outcome.error)}\n\n${restartMsg}`)
          break
        case 'failedAndNotPutBack':
          agent.config.logger.error(
            `ImportWallet: failed, and the wallet was not put back: ${(outcome.putBackError as Error)?.name}`
          )
          untilPutBack(outcome.error, outcome.putBackError)
          break
      }
    } catch (error: any) {
      // eslint-disable-next-line no-console
      console.error('Import wallet error:', (error as Error)?.name)
      // What threw is not known to have left the wallet in place or not: say the error, and ask for nothing false.
      if (walletWaitsToBePutBack()) untilPutBack(error, error)
      else untilRestart(String(t('Error.Problem')), `${wordsFor(error)}\n\n${restartMsg}`)
    } finally {
      setIsImporting(false)
    }
  }

  const isButtonDisabled = !password || !selectedFile || isImporting

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <KeyboardSpace style={{ flex: 1 }} android={{ behavior: 'height', keyboardVerticalOffset: 20 }}>
        <ScrollView style={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.iconContainer}>
            <Assets.svg.walletImport width={80} height={80} fill={ColorPalette.brand.primary} />
          </View>

          <View style={styles.description}>
            <ThemedText>{String(t('Settings.ImportWalletDescription'))}</ThemedText>
          </View>

          <ThemedText style={styles.fieldLabel}>{String(t('Settings.ImportWalletSelectFile'))}</ThemedText>
          <TouchableOpacity
            style={styles.fileSelector}
            onPress={handleSelectFile}
            disabled={isImporting}
            accessibilityState={{ disabled: isImporting }}
            testID={testIdWithKey('ImportSelectFile')}
          >
            <ThemedText style={[styles.fileSelectorText, !selectedFile && styles.fileSelectorPlaceholder]}>
              {selectedFile ? selectedFile.split('/').pop() : String(t('Settings.ImportWalletNoFileSelected'))}
            </ThemedText>
            <Icon name="folder-open" size={22} color={ColorPalette.brand.primary} />
          </TouchableOpacity>
          <ThemedText style={styles.fileHelp}>{String(t('Settings.ImportWalletFileHelp'))}</ThemedText>
          {pickerSlow && (
            <View
              style={styles.infoCard}
              testID={testIdWithKey('ImportPickerNotOpened')}
              accessibilityLiveRegion="polite"
            >
              <Icon name="info-outline" size={22} color={ColorPalette.notification.infoIcon} style={styles.cardIcon} />
              <ThemedText style={[styles.cardText, { color: ColorPalette.notification.infoText }]}>
                {String(t('Settings.ImportWalletPickerNotOpened'))}
              </ThemedText>
            </View>
          )}

          <ThemedText style={[styles.fieldLabel, { marginTop: Spacing.lg }]}>
            {String(t('Settings.ImportWalletPasswordLabel'))}
          </ThemedText>
          <TextInput
            style={styles.textInput}
            value={password}
            onChangeText={setPassword}
            placeholder={String(t('Settings.ImportWalletPasswordPlaceholder'))}
            placeholderTextColor={ColorPalette.grayscale.mediumGrey}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            testID={testIdWithKey('ImportPassword')}
          />

          <View style={styles.warningCard}>
            <Icon name="warning" size={22} color={ColorPalette.notification.errorIcon} style={styles.cardIcon} />
            <ThemedText style={[styles.cardText, { color: ColorPalette.notification.errorText }]}>
              {String(t('Settings.ImportWalletReplaceWarning'))}
            </ThemedText>
          </View>

          <View style={styles.buttonContainer}>
            <Button
              title={
                isImporting ? String(t('Settings.ImportWalletImporting')) : String(t('Settings.ImportWalletConfirm'))
              }
              buttonType={ButtonType.Primary}
              accessibilityLabel={String(t('Settings.ImportWalletConfirm'))}
              testID={testIdWithKey('ImportButton')}
              onPress={confirmImport}
              disabled={isButtonDisabled}
            >
              {isImporting && <ButtonLoading />}
            </Button>
          </View>

          <View style={[styles.infoCard, { marginBottom: Spacing.xl }]}>
            <Icon name="info-outline" size={22} color={ColorPalette.notification.infoIcon} style={styles.cardIcon} />
            <ThemedText style={[styles.cardText, { color: ColorPalette.notification.infoText }]}>
              {String(t('Settings.ImportWalletPasswordHint'))}
            </ThemedText>
          </View>
        </ScrollView>
      </KeyboardSpace>
    </SafeAreaView>
  )
}

export default ImportWallet
