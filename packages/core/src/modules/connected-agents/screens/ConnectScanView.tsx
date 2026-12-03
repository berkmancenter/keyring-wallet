import { HeaderHeightContext } from '@react-navigation/elements'
import React, { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import SVGOverlay, { MaskType } from '../../../components/misc/SVGOverlay'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { testIdWithKey } from '../../../utils/testable'
import { useMeasuredKeyboardOffset } from '../../trust-tasks/screens/keyboardOffset'
import PairCommandRow from '../components/PairCommandRow'
import { AGENT_COLORS } from '../components/agentStyle'

/**
 * The scan screen's own dark ground, behind the camera and behind the pasting step's white heading. Fixed here, not
 * read from the theme: a theme's `brand.secondaryBackground` is light in Keyring's theme (#F5F5F5), and white words
 * on it cannot be read.
 */
export const SCAN_BACKGROUND = '#0C1118'

const styles = StyleSheet.create({
  // The standard scanner's frame (components/misc/QRScanner.tsx): the camera fills the screen behind the viewfinder
  // mask, with one line at the top and the way out at the bottom.
  screen: { flex: 1, backgroundColor: SCAN_BACKGROUND },
  frame: { flex: 1, justifyContent: 'space-between' },
  message: { marginHorizontal: 40, flexDirection: 'row', alignItems: 'center', alignSelf: 'center', paddingTop: 30 },
  icon: { color: '#FFFFFF', padding: 4 },
  title: { color: '#FFFFFF', marginHorizontal: 10, textAlign: 'center' },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: 8, marginBottom: 60 },
  linkText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: '#FFFFFF', textDecorationLine: 'underline' },
  // Above the camera, and above the pasting step's title (eb, 283.x): how to get a code, before any scanner. A light
  // block, so the row's own colours read; it takes its height from the camera's.
  top: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, gap: 4, backgroundColor: '#F4F4F5' },
  cameraArea: { flex: 1 },
  // Pasting: the title stays at the top, as before; the field below it.
  pasteTitle: { flex: 1, justifyContent: 'center', paddingHorizontal: 16 },
  pasteTitleText: { fontFamily: 'SourceSans3-Bold', fontSize: 21, color: '#FFFFFF', textAlign: 'center' },
  paste: { padding: 16, gap: 12, backgroundColor: '#F4F4F5' },
  // The paste panel scrolls when the keyboard leaves it less room than it needs (a long command, a small phone); it
  // takes only its own height otherwise, so the title above keeps the rest.
  pasteScroll: { flexGrow: 0, flexShrink: 1, backgroundColor: '#F4F4F5' },
  label: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.text },
  input: {
    borderWidth: 1.5,
    borderColor: AGENT_COLORS.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'SourceSans3-Regular',
    fontSize: 16,
    color: AGENT_COLORS.text,
    backgroundColor: '#FFFFFF',
  },
})

export interface ConnectScanViewProps {
  /**
   * The camera, which reads a code and calls `onLink` with it. Passed in, so this view holds no camera permission
   * logic and a render test needs no camera.
   */
  camera: React.ReactNode
  /** A link read by the camera or pasted: the same path from here on (`scan` in the pairing machine). */
  onLink: (link: string) => void
  /** The filled-in pairing command, for the row's Share (`usePairCommand`); without it the row has no Share. */
  pairCommand?: string
  /**
   * A line above the pairing command, never in the way of the camera or the paste (the HCP scanner's "be a member of a
   * community first" when this VTA lists no identity). Left out, nothing.
   */
  notice?: React.ReactNode
}

/**
 * "Scan the code in your terminal" (§6 "Scan step"; canvas frame 2), with "Paste the link instead", the path that
 * needs no camera (§6, Accessibility). A pasted link goes where a scanned one goes.
 *
 * Drawn in Keyring's standard scanner frame (components/misc/QRScanner.tsx): the camera fills the screen, behind the
 * same viewfinder mask, with the title as its one line at the top (with the scan icon) and "Paste the link instead"
 * at the bottom. Only the words are this flow's own.
 */
const ConnectScanView: React.FC<ConnectScanViewProps> = ({ camera, onLink, pairCommand, notice }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const [pasting, setPasting] = useState(false)
  // The keyboard avoider's offset is where it starts on screen, measured (#1408): in the My Agent tab the stack's header
  // height leaves out the status bar and the tab's safe area and banners above it, and in the HCP sheet the context
  // holds the AI agents screen's header, not this sheet's top. The header's height is only the value until measured.
  const keyboard = useMeasuredKeyboardOffset(useContext(HeaderHeightContext) ?? 0)
  const [link, setLink] = useState('')
  const pasted = link.trim()
  // How to get a code, before any scanner (eb, 283.x): at the top in both steps, never inside the paste panel, which is
  // for pasting only. TODO(D63): the row goes with `pairCommand.ts`.
  const top = (
    <View style={styles.top} testID={testIdWithKey('ConnectScanTop')}>
      {notice}
      <PairCommandRow command={pairCommand} />
    </View>
  )

  if (pasting)
    return (
      // The field takes focus at once, so the keyboard is up from the start: the panel moves above it, and the title
      // above gives up its room first. keyboard-controller's avoider, with padding on both platforms: the app draws
      // under the system bars (KeyboardProvider), so on Android the window no longer resizes for the keyboard.
      <KeyboardAvoidingView
        ref={keyboard.ref}
        onLayout={keyboard.onLayout}
        style={styles.screen}
        behavior="padding"
        keyboardVerticalOffset={keyboard.offset}
        testID={testIdWithKey('ConnectScan')}
      >
        {top}
        <View style={styles.pasteTitle}>
          <ThemedText style={styles.pasteTitleText} accessibilityRole="header">
            {t('ConnectedAgents.ScanTitle')}
          </ThemedText>
        </View>
        <ScrollView
          style={styles.pasteScroll}
          contentContainerStyle={styles.paste}
          keyboardShouldPersistTaps="handled"
          testID={testIdWithKey('ConnectScanPastePanel')}
        >
          <ThemedText style={styles.label}>{t('ConnectedAgents.PasteLinkInstead')}</ThemedText>
          <TextInput
            style={styles.input}
            value={link}
            onChangeText={setLink}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={t('ConnectedAgents.PasteLinkInstead')}
            testID={testIdWithKey('ConnectScanLink')}
          />
          <Button
            title={t('Global.Continue')}
            buttonType={ButtonType.Primary}
            onPress={() => pasted && onLink(pasted)}
            disabled={!pasted}
            testID={testIdWithKey('ConnectScanLinkContinue')}
            accessibilityLabel={t('Global.Continue')}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    )

  return (
    <View style={styles.screen} testID={testIdWithKey('ConnectScan')}>
      {top}
      <View style={styles.cameraArea}>
        {camera}
        <View style={StyleSheet.absoluteFill} pointerEvents="none" testID={testIdWithKey('ConnectScanOverlay')}>
          <SVGOverlay maskType={MaskType.QR_CODE} strokeColor={ColorPalette.grayscale.white} />
        </View>
        {/* box-none: the frame spans the screen, so only its title and link take taps; the rest reach the camera. */}
        <View style={styles.frame} pointerEvents="box-none">
          <View style={styles.message}>
            <Icon name="qrcode-scan" size={40} style={styles.icon} />
            <ThemedText variant="title" style={styles.title} accessibilityRole="header">
              {t('ConnectedAgents.ScanTitle')}
            </ThemedText>
          </View>
          <TouchableOpacity
            style={styles.link}
            onPress={() => setPasting(true)}
            testID={testIdWithKey('ConnectScanPaste')}
            accessibilityRole="button"
            accessibilityLabel={t('ConnectedAgents.PasteLinkInstead')}
          >
            <ThemedText style={styles.linkText}>{t('ConnectedAgents.PasteLinkInstead')}</ThemedText>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  )
}

export default ConnectScanView
