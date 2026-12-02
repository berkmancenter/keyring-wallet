import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Keyboard, StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../components/buttons/Button'
import { InlineMessageProps } from '../components/inputs/InlineErrorText'
import PINInput from '../components/inputs/PINInput'
import { InfoBoxType } from '../components/misc/InfoBox'
import PopupModal from '../components/modals/PopupModal'
import { ThemedText } from '../components/texts/ThemedText'
import ScreenWrapper from '../components/views/ScreenWrapper'
import { minPINLength } from '../constants'
import { TOKENS, useServices } from '../container-api'
import { useAnimatedComponents } from '../contexts/animated-components'
import { LockoutReason, useAuth } from '../contexts/auth'
import { useTheme } from '../contexts/theme'
import { usePINCheckAttempts } from '../hooks/lockout'
import usePreventScreenCapture from '../hooks/screen-capture'
import { testIdWithKey } from '../utils/testable'
import { InlineErrorType } from '../components/inputs/InlineErrorText'

type PINVerifyProps = {
  setAuthenticated: (...args: any[]) => void
  usage?: PINEntryUsage
  onCancelAuth?: React.Dispatch<React.SetStateAction<boolean>> | (() => void)
}

export enum PINEntryUsage {
  PINCheck,
  ChangeBiometrics,
  ChangePIN,
  ChangeHardwareAttestation,
  /** Confirming a signing act with the Keyring PIN while Biometric Unlock is off (IN-452). */
  ConfirmAction,
}

const PINVerify: React.FC<PINVerifyProps> = ({ setAuthenticated, usage = PINEntryUsage.PINCheck, onCancelAuth }) => {
  const { t } = useTranslation()
  const { verifyPIN, lockOutUser } = useAuth()
  const [PIN, setPIN] = useState<string>('')
  // Bumped after a wrong PIN: the field empties and takes focus again (IN-257).
  const [clearSignal, setClearSignal] = useState(0)
  const [continueDisabled, setContinueDisabled] = useState(false)
  const [loading, setLoading] = useState(false)
  const [alertModalVisible, setAlertModalVisible] = useState<boolean>(false)
  // The PIN check counts attempts, like the unlock screen: the same count and the same lockout (hooks/lockout.ts).
  const lockApp = useCallback(() => lockOutUser(LockoutReason.Logout), [lockOutUser])
  const attempts = usePINCheckAttempts(lockApp)
  const [wrongPINMessage, setWrongPINMessage] = useState<string>()
  const { ColorPalette, Spacing } = useTheme()
  const { ButtonLoading, LoadingSpinner } = useAnimatedComponents()
  const [inlineMessageField, setInlineMessageField] = useState<InlineMessageProps>()
  const [{ preventScreenCapture }, inlineMessages] = useServices([TOKENS.CONFIG, TOKENS.INLINE_ERRORS])
  usePreventScreenCapture(preventScreenCapture)

  const clearAlertModal = useCallback(() => {
    setAlertModalVisible(false)
    usage !== PINEntryUsage.ChangePIN && setAuthenticated(false)
  }, [setAlertModalVisible, setAuthenticated, usage])

  const onPINInputCompleted = useCallback(
    async (userPinInput?: string) => {
      setLoading(true)
      setContinueDisabled(true)
      const isPINVerified = await verifyPIN(userPinInput ? userPinInput : PIN)
      if (isPINVerified) {
        attempts.right()
        setAuthenticated(usage === PINEntryUsage.ChangePIN ? userPinInput : true)
      } else {
        setPIN('')
        setClearSignal((n) => n + 1)
        const outcome = attempts.wrong()
        // Locked: the app locks, and the unlock flow shows the lockout screen. Nothing more to say here.
        if (outcome.lockedOut) return
        const message =
          outcome.attemptsLeft > 1
            ? t('PINEnter.IncorrectPINTries', { tries: outcome.attemptsLeft })
            : outcome.attemptsLeft === 1
              ? t('PINEnter.LastTryBeforeTimeout')
              : t('PINEnter.IncorrectPIN')
        // The alert's title already says "Incorrect PIN": its body carries only the count of tries left.
        setWrongPINMessage(outcome.attemptsLeft >= 1 ? message : undefined)
        if (inlineMessages.enabled) {
          setInlineMessageField({
            message,
            inlineType: InlineErrorType.error,
            config: inlineMessages,
          })
        } else setAlertModalVisible(true)
      }
      setLoading(false)
      setContinueDisabled(false)
    },
    [verifyPIN, setLoading, setAuthenticated, setContinueDisabled, PIN, inlineMessages, t, usage, attempts]
  )

  const inputLabelText = {
    [PINEntryUsage.ChangeBiometrics]: t('PINEnter.ChangeBiometricsInputLabel'),
    [PINEntryUsage.ChangeHardwareAttestation]: t('PINEnter.ChangeHardwareAttestationInputLabel'),
    [PINEntryUsage.PINCheck]: t('PINEnter.AppSettingChangedEnterPIN'),
    [PINEntryUsage.ChangePIN]: t('PINChange.EnterOldPIN'),
    [PINEntryUsage.ConfirmAction]: t('PINEnter.ConfirmActionEnterPIN'),
  }

  const inputTestId = {
    [PINEntryUsage.ChangeBiometrics]: 'BiometricChangedEnterPIN',
    [PINEntryUsage.ChangeHardwareAttestation]: 'HardwareAttestationChangedEnterPIN',
    [PINEntryUsage.PINCheck]: 'AppSettingChangedEnterPIN',
    [PINEntryUsage.ChangePIN]: 'EnterOldPIN',
    [PINEntryUsage.ConfirmAction]: 'ConfirmActionEnterPIN',
  }

  const primaryButtonText = {
    [PINEntryUsage.ChangeBiometrics]: t('Global.Continue'),
    [PINEntryUsage.ChangeHardwareAttestation]: t('Global.Continue'),
    [PINEntryUsage.PINCheck]: t('PINEnter.AppSettingSave'),
    [PINEntryUsage.ChangePIN]: t('Global.Continue'),
    [PINEntryUsage.ConfirmAction]: t('Global.Confirm'),
  }

  const primaryButtonTestId = {
    [PINEntryUsage.ChangeBiometrics]: 'Continue',
    [PINEntryUsage.ChangeHardwareAttestation]: 'Continue',
    [PINEntryUsage.PINCheck]: 'AppSettingSave',
    [PINEntryUsage.ChangePIN]: 'Continue',
    [PINEntryUsage.ConfirmAction]: 'ConfirmActionWithPIN',
  }

  const helpText = {
    [PINEntryUsage.ChangeBiometrics]: t('PINEnter.ChangeBiometricsSubtext'),
    [PINEntryUsage.ChangeHardwareAttestation]: t('PINEnter.ChangeHardwareAttestationSubtext'),
    [PINEntryUsage.PINCheck]: t('PINEnter.AppSettingChanged'),
    [PINEntryUsage.ChangePIN]: '',
    [PINEntryUsage.ConfirmAction]: '',
  }

  const isContinueDisabled = continueDisabled || PIN.length < minPINLength

  const style = StyleSheet.create({
    screenContainer: {
      flex: 1,
      padding: Spacing.md,
      backgroundColor: ColorPalette.brand.primaryBackground,
      justifyContent: 'space-between',
    },
    buttonContainer: {
      width: '100%',
    },
    helpText: {
      alignSelf: 'auto',
      textAlign: 'left',
      marginBottom: 40,
    },
    inputLabelText: {
      alignSelf: 'auto',
      textAlign: 'left',
      marginBottom: 20,
    },
    modalText: {
      marginVertical: 5,
    },
    changeBiometricsHeader: {
      marginTop: 0,
      marginBottom: Spacing.xl,
    },
    loadingContainer: {
      justifyContent: 'center',
      alignItems: 'center',
      flex: 1,
    },
  })

  return (
    <ScreenWrapper padded={false} keyboardActive>
      <View style={style.screenContainer}>
        <View>
          {usage === PINEntryUsage.ChangeBiometrics && (
            <ThemedText variant="headingThree" style={style.changeBiometricsHeader}>
              {t('PINEnter.ChangeBiometricsHeader')}
            </ThemedText>
          )}
          {usage === PINEntryUsage.ChangeHardwareAttestation && (
            <ThemedText variant="headingTwo" style={style.changeBiometricsHeader}>
              {t('PINEnter.ChangeHardwareAttestationHeader')}
            </ThemedText>
          )}
          {usage !== PINEntryUsage.ChangePIN && helpText[usage] !== '' && (
            <ThemedText style={style.helpText}>{helpText[usage]}</ThemedText>
          )}
          <ThemedText variant="bold" style={style.inputLabelText}>
            {inputLabelText[usage]}
            {(usage === PINEntryUsage.ChangeBiometrics || usage === PINEntryUsage.ChangeHardwareAttestation) && (
              <ThemedText variant="caption">
                {` `}
                {t('PINEnter.ChangeBiometricsInputLabelParenthesis')}
              </ThemedText>
            )}
          </ThemedText>
          <PINInput
            clearSignal={clearSignal}
            onPINChanged={async (userPinInput: string) => {
              setInlineMessageField(undefined)
              setPIN(userPinInput)
              if (userPinInput.length === minPINLength) {
                Keyboard.dismiss()
                usage === PINEntryUsage.ChangePIN && (await onPINInputCompleted(userPinInput))
              }
            }}
            testID={testIdWithKey(inputTestId[usage])}
            accessibilityLabel={inputLabelText[usage]}
            autoFocus={true}
            inlineMessage={inlineMessageField}
            onSubmitEditing={async (userPinInput) => {
              await onPINInputCompleted(userPinInput)
            }}
          />
        </View>
        {usage === PINEntryUsage.ChangePIN && loading && (
          <View style={style.loadingContainer}>
            <LoadingSpinner size={50} color={ColorPalette.brand.primary} />
          </View>
        )}
        {usage !== PINEntryUsage.ChangePIN && (
          <View style={style.buttonContainer}>
            <Button
              title={primaryButtonText[usage]}
              buttonType={ButtonType.Primary}
              testID={testIdWithKey(primaryButtonTestId[usage])}
              disabled={isContinueDisabled}
              accessibilityLabel={primaryButtonText[usage]}
              onPress={async () => {
                await onPINInputCompleted()
              }}
            >
              {loading && <ButtonLoading />}
            </Button>
          </View>
        )}
        {(usage === PINEntryUsage.PINCheck || usage === PINEntryUsage.ConfirmAction) && (
          <View style={[style.buttonContainer, { marginTop: 10 }]}>
            <Button
              title={t('PINEnter.AppSettingCancel')}
              buttonType={ButtonType.Secondary}
              testID={testIdWithKey('AppSettingCancel')}
              accessibilityLabel={t('PINEnter.AppSettingCancel')}
              onPress={() => onCancelAuth?.(false)}
            />
          </View>
        )}
      </View>
      {alertModalVisible && (
        <PopupModal
          notificationType={InfoBoxType.Info}
          title={t('PINEnter.IncorrectPIN')}
          bodyContent={wrongPINMessage ? <ThemedText>{wrongPINMessage}</ThemedText> : undefined}
          onCallToActionLabel={t('Global.Okay')}
          onCallToActionPressed={clearAlertModal}
        />
      )}
    </ScreenWrapper>
  )
}

export default PINVerify
