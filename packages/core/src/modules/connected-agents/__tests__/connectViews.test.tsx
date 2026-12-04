/**
 * Agent connect, the first half of the connect flow as views (plan §6; canvas frames 1, 1b, 2, 3, 4, 18, K23): the
 * name step and the guard before it, the scan step with its paste path, the number entry, and how a connect ends.
 * Views only: the routes and the pairing hooks are wired in a later PR.
 */
import { HeaderHeightContext } from '@react-navigation/elements'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import React from 'react'
import { AccessibilityInfo, type LayoutChangeEvent, Platform, StyleSheet, Text, View } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import { testIdWithKey } from '../../../utils/testable'
import { PickerMemory } from '../components/MemoryPicker'
import { CONNECT_END_KEY, ConnectEnd } from '../failureCopy'
import { MATCH_NUMBER_DIGITS } from '../pairing'
import ConnectAgentForm, { ConnectGuard } from '../screens/ConnectAgentForm'
import ConnectFailureView from '../screens/ConnectFailureView'
import ConnectNumberView from '../screens/ConnectNumberView'
import SVGOverlay, { MaskType } from '../../../components/misc/SVGOverlay'
import ConnectScanView, { SCAN_BACKGROUND } from '../screens/ConnectScanView'
import { ThemeProvider } from '../../../contexts/theme'
import { bifoldTheme } from '../../../theme'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const EN = (en as unknown as { ConnectedAgents: Record<string, string> }).ConnectedAgents

const MEMORIES: PickerMemory[] = [
  { id: 'keyring-memory-aaaa', name: 'Education', containsOthers: false },
  { id: 'keyring-memory-bbbb', name: 'Work', containsOthers: true },
]

describe('ConnectAgentForm', () => {
  const form = (over: Partial<React.ComponentProps<typeof ConnectAgentForm>> = {}) => {
    const props = {
      guard: 'ok' as ConnectGuard,
      memories: MEMORIES,
      onCreateMemory: jest.fn(),
      onContinue: jest.fn(),
      onClose: jest.fn(),
      ...over,
    }
    return { props, tree: show(<ConnectAgentForm {...props} />) }
  }
  const continueButton = (tree: ReturnType<typeof show>) => tree.getByTestId(id('ConnectAgentContinue'))

  it('waits for the guard before showing anything to fill in', () => {
    const { tree } = form({ guard: 'checking' })
    expect(tree.getByTestId(id('ConnectAgentChecking'))).toBeTruthy()
    expect(tree.queryByTestId(id('ConnectAgentName'))).toBeNull()
  })

  it.each([
    ['notAdministrator', 'ConnectedAgents.NotAnAdministrator'],
    ['vtaTooOld', 'ConnectedAgents.VtaTooOld'],
    ['unreachable', 'ConnectedAgents.FailUnreachable'],
  ] as const)('ends the connect for %s: its line and Close, no name, no picker, no "New memory"', (guard, words) => {
    const { props, tree } = form({ guard })
    expect(tree.getByText(words)).toBeTruthy()
    expect(tree.queryByTestId(id('ConnectAgentName'))).toBeNull()
    expect(tree.queryByTestId(id('MemoryPicker'))).toBeNull()
    expect(tree.queryByTestId(id('MemoryPickerNew'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('ConnectFailureClose')))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('shows the §6 name step: the picker, both purposes shown not picked, 4 hours with no choice, the helpers', () => {
    const { tree } = form()
    for (const key of [
      'NameThisAgent',
      'MemoryItCanUse',
      'NameHelper',
      'PurposesTitle',
      'PurposePersonalisation',
      'PurposeTaskExecution',
      'ForFourHours',
      'ForFourHoursHelper',
    ]) {
      expect([key, tree.queryAllByText(`ConnectedAgents.${key}`).length]).toEqual([key, 1])
    }
    // The pairing command is no longer on the form (eb, 283.x): the scanner it leads to draws it, before the camera.
    expect(tree.queryByText('ConnectedAgents.PairCommandShareLine')).toBeNull()
    expect(tree.getByTestId(id('MemoryPicker'))).toBeTruthy()
    // The purposes are not checkboxes: nothing on this step picks them.
    expect(tree.getAllByTestId(id('MemoryPickerRow'))).toHaveLength(MEMORIES.length)
  })

  it('holds "Continue" until there is a name, then hands on the name, the memories picked and both purposes', () => {
    const { props, tree } = form()
    expect(continueButton(tree).props.accessibilityState.disabled).toBe(true)
    fireEvent.changeText(tree.getByTestId(id('ConnectAgentName')), '   ')
    expect(continueButton(tree).props.accessibilityState.disabled).toBe(true)
    fireEvent.changeText(tree.getByTestId(id('ConnectAgentName')), '  Notes helper ')
    fireEvent.press(tree.getAllByTestId(id('MemoryPickerRow'))[0])
    fireEvent.press(continueButton(tree))
    expect(props.onContinue).toHaveBeenCalledWith({
      name: 'Notes helper',
      memoryContexts: ['keyring-memory-aaaa'],
      purposes: ['personalisation', 'taskExecution'],
    })
  })

  it('lets an agent go on with no memory picked (§6: nothing selected is allowed)', () => {
    const { props, tree } = form()
    fireEvent.changeText(tree.getByTestId(id('ConnectAgentName')), 'Notes helper')
    fireEvent.press(continueButton(tree))
    expect(props.onContinue).toHaveBeenCalledWith(expect.objectContaining({ memoryContexts: [] }))
  })

  it('memories that could not be listed: says so, and an agent can still be connected with none', () => {
    const onReadMemories = jest.fn()
    const { props, tree } = form({ memories: undefined, memoriesFailed: true, onReadMemories })
    expect(tree.getByTestId(id('MemoriesFailed'))).toBeTruthy()
    expect(tree.queryByTestId(id('MemoryPickerLoading'))).toBeNull()
    expect(tree.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(true)
    fireEvent.press(tree.getByTestId(id('MemoriesTryAgain')))
    expect(onReadMemories).toHaveBeenCalledTimes(1)
    fireEvent.changeText(tree.getByTestId(id('ConnectAgentName')), 'Notes helper')
    fireEvent.press(continueButton(tree))
    expect(props.onContinue).toHaveBeenCalledWith(expect.objectContaining({ memoryContexts: [] }))
  })

  it('holds "Continue" while the memories are listed and while a new memory is being named', () => {
    const loading = form({ memories: undefined }).tree
    fireEvent.changeText(loading.getByTestId(id('ConnectAgentName')), 'Notes helper')
    expect(loading.getByTestId(id('MemoryPickerLoading'))).toBeTruthy()
    expect(loading.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(true)
    expect(continueButton(loading).props.accessibilityState.disabled).toBe(true)

    const { tree } = form()
    fireEvent.changeText(tree.getByTestId(id('ConnectAgentName')), 'Notes helper')
    expect(continueButton(tree).props.accessibilityState.disabled).toBe(false)
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    expect(continueButton(tree).props.accessibilityState.disabled).toBe(true)
    // Control: closing the field frees it again.
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    expect(continueButton(tree).props.accessibilityState.disabled).toBe(false)
  })
})

// The paste step's keyboard avoider is keyboard-controller's, which the jest mock draws as a plain View: the View
// that carries the step's testID.
const HEADER = 91
// Where the avoider starts on screen: below the status bar, the tab's safe area and banners, and the header.
const ON_SCREEN = 153
type Measured = {
  measureInWindow?: (cb: (x: number, y: number) => void) => void
  measure?: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void
}
const pasting = () => {
  const tree = render(
    <BasicAppContext>
      <HeaderHeightContext.Provider value={HEADER}>
        <ConnectScanView
          camera={null}
          onLink={jest.fn()}
          pairCommand="vta-agent-memory pair --vta-did did:web:a --granter-did did:peer:2.b"
        />
      </HeaderHeightContext.Provider>
    </BasicAppContext>
  )
  fireEvent.press(tree.getByTestId(id('ConnectScanPaste')))
  return tree
}
const avoiderOf = (tree: ReturnType<typeof render>) => {
  const views = tree.UNSAFE_queryAllByType(View).filter((v) => v.props.testID === id('ConnectScan'))
  expect(views).toHaveLength(1)
  return views[0]
}
// React Native's jest View never answers measureInWindow or measure: the avoider answers ON_SCREEN here, every other
// View 0, so a measurement of the wrong view gives 0, and none at all leaves the header's height.
const layOut = (tree: ReturnType<typeof render>) => {
  const avoider = avoiderOf(tree)
  for (const view of tree.UNSAFE_queryAllByType(View)) {
    const instance = view.instance as Measured | null
    if (!instance) continue
    const y = view === avoider ? ON_SCREEN : 0
    instance.measureInWindow = (cb) => cb(0, y)
    instance.measure = (cb) => cb(0, 0, 400, 600, 0, y)
  }
  const { onLayout } = avoider.props as { onLayout?: (e: LayoutChangeEvent) => void }
  expect(onLayout).toBeDefined()
  act(() => onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } } as LayoutChangeEvent))
}

describe('ConnectScanView', () => {
  it('keeps the paste panel above the keyboard: a keyboard avoider around it, and the panel scrolls', () => {
    const tree = pasting()
    expect(avoiderOf(tree).props.behavior).toBe('padding')
    const panel = tree.getByTestId(id('ConnectScanPastePanel'))
    expect(panel.type).toBe('RCTScrollView')
    expect(within(panel).getByTestId(id('ConnectScanLink'))).toBeTruthy()
    expect(within(panel).getByTestId(id('ConnectScanLinkContinue'))).toBeTruthy()
    // The panel is for pasting only (eb, 283.x): the pairing command sits above, at the top of the screen.
    expect(within(panel).queryByTestId(id('PairCommandRow'))).toBeNull()
    expect(within(avoiderOf(tree)).getByTestId(id('ConnectScanTop'))).toBeTruthy()
  })

  it("once laid out, the avoider is offset by where it starts on screen, measured, not by the header's height", () => {
    const tree = pasting()
    layOut(tree)
    expect(avoiderOf(tree).props.keyboardVerticalOffset).toBe(ON_SCREEN)
  })

  it("until it is laid out, by the header's height", () => {
    expect(avoiderOf(pasting()).props.keyboardVerticalOffset).toBe(HEADER)
  })

  describe('on Android', () => {
    const os = Platform.OS
    beforeEach(() => {
      Platform.OS = 'android'
    })
    afterEach(() => {
      Platform.OS = os
    })

    it('pads too (the window does not resize under the app-wide KeyboardProvider), offset as measured', () => {
      const tree = pasting()
      expect(avoiderOf(tree).props.behavior).toBe('padding')
      layOut(tree)
      expect(avoiderOf(tree).props.keyboardVerticalOffset).toBe(ON_SCREEN)
    })
  })

  it('shows the camera and "Scan the code in your terminal"', () => {
    const tree = show(<ConnectScanView camera={<Text>camera here</Text>} onLink={jest.fn()} />)
    expect(tree.getByText('ConnectedAgents.ScanTitle')).toBeTruthy()
    expect(tree.getByText('camera here')).toBeTruthy()
  })

  it("is drawn in Keyring's standard scanner frame: the camera fills the screen behind the viewfinder mask", () => {
    const tree = show(<ConnectScanView camera={<Text testID="the-camera">camera here</Text>} onLink={jest.fn()} />)
    // The pairing command first (eb, 283.x: setup before any scanner), then the camera filling the rest of the screen,
    // as in components/misc/QRScanner.tsx.
    type Node = { props?: { testID?: string }; children?: (Node | string)[] | null }
    const find = (node: Node | string | null, testID: string): Node | undefined => {
      if (!node || typeof node === 'string') return undefined
      if (node.props?.testID === testID) return node
      for (const child of node.children ?? []) {
        const found = find(child, testID)
        if (found) return found
      }
      return undefined
    }
    const screen = find(tree.toJSON() as Node, id('ConnectScan'))
    expect((screen?.children?.[0] as Node)?.props?.testID).toBe(id('ConnectScanTop'))
    const cameraArea = screen?.children?.[1] as Node
    expect((cameraArea?.children?.[0] as Node)?.props?.testID).toBe('the-camera')
    // The same viewfinder mask, the standard scanner's: a QR code mask in white, laid over the whole screen.
    const overlay = tree.getByTestId(id('ConnectScanOverlay'))
    expect(overlay.props.pointerEvents).toBe('none')
    expect(tree.UNSAFE_getByType(SVGOverlay).props).toMatchObject({ maskType: MaskType.QR_CODE })
    // CONTROL: pasting draws no camera and no mask.
    fireEvent.press(tree.getByTestId(id('ConnectScanPaste')))
    expect(tree.queryByTestId('the-camera')).toBeNull()
    expect(tree.queryByTestId(id('ConnectScanOverlay'))).toBeNull()
  })

  it('lets taps through to the camera: the full-screen frame takes only its own title and link', () => {
    const tree = show(<ConnectScanView camera={<Text testID="the-camera">camera here</Text>} onLink={jest.fn()} />)
    // The frame is the view that holds the title (it spans the screen, over the camera's focus area).
    const title = tree.getByText('ConnectedAgents.ScanTitle')
    let frame = title.parent
    while (frame && frame.props.pointerEvents === undefined) frame = frame.parent
    expect(frame?.props.pointerEvents).toBe('box-none')
    // CONTROL: the overlay above it is the mask, which takes no taps at all.
    expect(tree.getByTestId(id('ConnectScanOverlay')).props.pointerEvents).toBe('none')
  })

  it('keeps the paste link named for screen readers', () => {
    const tree = show(<ConnectScanView camera={<Text>camera here</Text>} onLink={jest.fn()} />)
    expect(tree.getByTestId(id('ConnectScanPaste')).props.accessibilityLabel).toBe('ConnectedAgents.PasteLinkInstead')
  })

  describe("in Keyring's own theme (brand.secondaryBackground #F5F5F5, core's is #313132)", () => {
    // WCAG relative luminance and contrast ratio.
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    const KEYRING_LIGHT = '#F5F5F5'
    const keyringLike = {
      ...bifoldTheme,
      themeName: 'keyring-like',
      ColorPalette: {
        ...bifoldTheme.ColorPalette,
        brand: { ...bifoldTheme.ColorPalette.brand, secondaryBackground: KEYRING_LIGHT },
      },
    }
    const showKeyring = (node: React.ReactElement) =>
      show(
        <ThemeProvider themes={[keyringLike]} defaultThemeName="keyring-like">
          {node}
        </ThemeProvider>
      )
    const ground = (tree: ReturnType<typeof show>) =>
      StyleSheet.flatten(tree.getByTestId(id('ConnectScan')).props.style).backgroundColor as string
    const ink = (tree: ReturnType<typeof show>) =>
      StyleSheet.flatten(tree.getByText('ConnectedAgents.ScanTitle').props.style).color as string

    it('the CONTROL: white words on that light grey fail the 4.5:1 contrast check', () => {
      expect(contrast('#FFFFFF', KEYRING_LIGHT)).toBeLessThan(4.5)
    })

    it("the pasting step's heading can be read: dark ground, white words, at least 4.5:1", () => {
      const tree = showKeyring(<ConnectScanView camera={<Text>camera here</Text>} onLink={jest.fn()} />)
      fireEvent.press(tree.getByTestId(id('ConnectScanPaste')))
      expect(ground(tree)).toBe(SCAN_BACKGROUND)
      expect(ground(tree)).not.toBe(KEYRING_LIGHT)
      expect(contrast(ink(tree), ground(tree))).toBeGreaterThanOrEqual(4.5)
    })

    it("so can the scanning step's, before the camera draws", () => {
      const tree = showKeyring(<ConnectScanView camera={<Text>camera here</Text>} onLink={jest.fn()} />)
      expect(contrast(ink(tree), ground(tree))).toBeGreaterThanOrEqual(4.5)
    })
  })

  it('takes a pasted link instead, sent where a scanned one goes', () => {
    const onLink = jest.fn()
    const tree = show(<ConnectScanView camera={<Text>camera here</Text>} onLink={onLink} />)
    fireEvent.press(tree.getByTestId(id('ConnectScanPaste')))
    expect(tree.queryByText('camera here')).toBeNull()
    const go = () => tree.getByTestId(id('ConnectScanLinkContinue'))
    expect(go().props.accessibilityState.disabled).toBe(true)
    fireEvent.changeText(tree.getByTestId(id('ConnectScanLink')), '  https://example.org/agent-connect?_oob=abc  ')
    fireEvent.press(go())
    expect(onLink).toHaveBeenCalledTimes(1)
    expect(onLink).toHaveBeenCalledWith('https://example.org/agent-connect?_oob=abc')
  })
})

describe('ConnectNumberView', () => {
  const field = (tree: ReturnType<typeof show>) => tree.getByTestId(id('ConnectNumberField'))
  const go = (tree: ReturnType<typeof show>) => tree.getByTestId(id('ConnectNumberContinue'))

  it('draws one cell per digit of the one constant, and the two-digit words while it is two', () => {
    expect(MATCH_NUMBER_DIGITS).toBe(2)
    const tree = show(<ConnectNumberView onSubmit={jest.fn()} onCancel={jest.fn()} />)
    expect(tree.getAllByTestId(id('ConnectNumberCell'), { includeHiddenElements: true })).toHaveLength(
      MATCH_NUMBER_DIGITS
    )
    expect(tree.getByText('ConnectedAgents.NumberBodyTwoDigits')).toBeTruthy()
    expect(field(tree).props.accessibilityLabel).toBe('ConnectedAgents.NumberFieldLabel')
    expect(field(tree).props.keyboardType).toBe('number-pad')
    // Control: four cells take the four-digit words.
    const four = show(<ConnectNumberView onSubmit={jest.fn()} onCancel={jest.fn()} cells={4} />)
    expect(four.getAllByTestId(id('ConnectNumberCell'), { includeHiddenElements: true })).toHaveLength(4)
    expect(four.getByText('ConnectedAgents.NumberBodyFourDigits')).toBeTruthy()
  })

  it('keeps digits only, announces each as it is typed, and holds "Continue" until every cell is filled', () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
    const tree = show(<ConnectNumberView onSubmit={jest.fn()} onCancel={jest.fn()} />)
    fireEvent.changeText(field(tree), '4a')
    expect(field(tree).props.value).toBe('4')
    expect(announce).toHaveBeenLastCalledWith('ConnectedAgents.NumberDigitFilled')
    expect(go(tree).props.accessibilityState.disabled).toBe(true)
    fireEvent.changeText(field(tree), '47')
    expect(announce).toHaveBeenCalledTimes(2)
    expect(go(tree).props.accessibilityState.disabled).toBe(false)
    announce.mockRestore()
  })

  it('sends the number once: one try', () => {
    const onSubmit = jest.fn()
    const tree = show(<ConnectNumberView onSubmit={onSubmit} onCancel={jest.fn()} />)
    fireEvent.changeText(field(tree), '47')
    fireEvent.press(go(tree))
    fireEvent.press(go(tree))
    // The keyboard's own submit is a second way in, and the button being disabled does not guard it.
    fireEvent(field(tree), 'submitEditing')
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith('47')
  })

  // "One try" stands on three layers, and the test above proves only that they hold together: removing any one of
  // them alone leaves it passing (measured). So each layer a person can reach is asserted on its own here; the third,
  // the check inside submit, is reached by no event while the other two stand, but it is load-bearing: with the
  // field lock removed it is what stops a second submit (measured in review: lock and check removed together, the
  // number is sent twice). Keep it.
  it('locks the field once the number is sent', () => {
    const tree = show(<ConnectNumberView onSubmit={jest.fn()} onCancel={jest.fn()} />)
    fireEvent.changeText(field(tree), '47')
    expect(field(tree).props.editable).toBe(true)
    fireEvent.press(go(tree))
    expect(field(tree).props.editable).toBe(false)
  })

  it('disables "Continue" once the number is sent, though every cell is still filled', () => {
    const tree = show(<ConnectNumberView onSubmit={jest.fn()} onCancel={jest.fn()} />)
    fireEvent.changeText(field(tree), '47')
    expect(go(tree).props.accessibilityState.disabled).toBe(false)
    fireEvent.press(go(tree))
    expect(field(tree).props.value).toBe('47')
    expect(go(tree).props.accessibilityState.disabled).toBe(true)
  })

  it('cancels', () => {
    const onCancel = jest.fn()
    const tree = show(<ConnectNumberView onSubmit={jest.fn()} onCancel={onCancel} />)
    fireEvent.press(tree.getByTestId(id('ConnectNumberCancel')))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('ConnectFailureView', () => {
  it('has words for every way a connect can end', () => {
    for (const [end, key] of Object.entries(CONNECT_END_KEY)) {
      const name = key.replace('ConnectedAgents.', '')
      const present = name in EN || `${name}_other` in EN
      expect([end, present]).toEqual([end, true])
    }
  })

  it.each(Object.keys(CONNECT_END_KEY) as ConnectEnd[])('says %s and offers only Close', async (end) => {
    const onClose = jest.fn()
    const tree = show(<ConnectFailureView end={end} minutesLeft={3} onClose={onClose} />)
    await waitFor(() => expect(tree.getByText(CONNECT_END_KEY[end])).toBeTruthy())
    expect(tree.getAllByRole('button')).toHaveLength(1)
    fireEvent.press(tree.getByTestId(id('ConnectFailureClose')))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps the wrong digits in their cells under the notice', () => {
    const tree = show(
      <ConnectFailureView end="wrong-number" typed="47" cells={MATCH_NUMBER_DIGITS} onClose={jest.fn()} />
    )
    expect(tree.getByText('ConnectedAgents.FailWrongNumber')).toBeTruthy()
    expect(tree.getAllByTestId(id('ConnectNumberCell'), { includeHiddenElements: true })).toHaveLength(2)
    expect(tree.getByText('4', { includeHiddenElements: true })).toBeTruthy()
    expect(tree.getByText('7', { includeHiddenElements: true })).toBeTruthy()
    // Control: another end draws no cells.
    const expired = show(<ConnectFailureView end="expired" typed="47" cells={2} onClose={jest.fn()} />)
    expect(expired.queryAllByTestId(id('ConnectNumberCell'), { includeHiddenElements: true })).toHaveLength(0)
  })
})
