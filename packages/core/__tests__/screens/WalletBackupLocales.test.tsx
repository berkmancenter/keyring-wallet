/**
 * The Import and Export Wallet screens, as a person reads them in each of the app's languages, through real i18next and
 * the real locale files. Every line on the screen and in its alerts comes from the locale: English reads exactly as it
 * did before these strings moved to keys, and French and Portuguese read their own text, not English.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import i18next from 'i18next'
import React from 'react'
import { TypedArrayEncoder } from '@credo-ts/core'
import { Alert, AppState, BackHandler, Platform, Share } from 'react-native'
import { pick } from 'react-native-document-picker'
import RNFS from 'react-native-fs'

import { translationResources } from '../../src/localization'
import ExportWallet from '../../src/screens/ExportWallet'
import ImportWallet from '../../src/screens/ImportWallet'
import { TOKENS } from '../../src/container-api'
import { testIdWithKey } from '../../src/utils/testable'
import * as walletImport from '../../src/utils/walletImport'
import { forgetWalletWaitingToBePutBack, walletWaitsToBePutBack } from '../../src/utils/walletImport'
import { BasicAppContext } from '../helpers/app'

let mockT: (key: string, options?: Record<string, unknown>) => string
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => mockT(key, options) }),
}))

jest.mock('react-native-document-picker', () => ({
  pick: jest.fn(),
  types: { allFiles: '*/*' },
}))

jest.mock('react-native-fs', () => ({
  CachesDirectoryPath: '/caches',
  DocumentDirectoryPath: '/documents',
  DownloadDirectoryPath: '/downloads',
  exists: jest.fn(async () => false),
  unlink: jest.fn(async () => undefined),
  mkdir: jest.fn(async () => undefined),
  copyFile: jest.fn(async () => undefined),
  readDir: jest.fn(async () => []),
}))

let mockAgent: any
let mockAgentLogger: { warn: jest.Mock; error: jest.Mock }
jest.mock('@bifold/react-hooks', () => ({
  useAgent: () => ({ agent: mockAgent }),
}))

const pickMock = pick as jest.Mock
const i18n = i18next.createInstance()
const tr = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string
const s = (key: string) => tr(`Settings.${key}`)

// The English these screens carried as literals before they moved to keys, word for word.
const ENGLISH_BEFORE: Record<string, string> = {
  ImportWalletFileHelp: 'Select all 3 backup files: .db, .db-shm, and .db-wal (hold to multi-select)',
  ImportWalletReplaceWarning:
    'Warning: Importing will replace ALL current wallet data with the backup. This action cannot be undone.',
  ImportWalletPasswordHint: 'You will need the password that was used when creating the backup.',
  ImportWalletImporting: 'Importing...',
  ImportWalletInvalidFileTitle: 'Invalid File',
  ImportWalletInvalidFile: 'Please select a wallet backup file (.db extension).',
  ImportWalletWalMissingTitle: 'WAL Files Missing',
  ImportWalletWalMissing:
    'You only selected the .db file. For a complete backup, please also select the .db-shm and .db-wal files if they exist.\n\nDo you want to continue with just the .db file?',
  ImportWalletContinueAnyway: 'Continue Anyway',
  ImportWalletPickErrorTitle: 'Error',
  ImportWalletPickError: 'Failed to select file. Please try again.',
  ImportWalletConfirmTitle: 'Confirm Import',
  ImportWalletConfirmMessage:
    'Importing a wallet backup will replace ALL current wallet data with the backup. This action cannot be undone.\n\nAfter import, you must fully close the app and reopen it.\n\nAre you sure you want to continue?',
  ImportWalletImportedIos:
    'Wallet imported successfully!\n\nPlease swipe this app closed from the App Switcher and reopen it to use your imported wallet.',
  ImportWalletImportedAndroid:
    'Wallet imported successfully!\n\nThe app will close now. Please reopen it to use your imported wallet.',
  ImportWalletErrorExists: 'A wallet already exists. Please delete the current wallet before importing.',
  ImportWalletErrorNotFound:
    'Backup file not found or could not be accessed. Please ensure you selected all 3 backup files (.db, .db-shm, .db-wal).',
  ImportWalletErrorBadPassword: 'Invalid password. Please enter the correct backup password.',
  ImportWalletErrorNoAccess: 'Cannot access the backup file. Please ensure you have the necessary permissions.',
  ImportWalletErrorIncomplete:
    'The backup file appears incomplete. Please ensure you selected all 3 backup files (.db, .db-shm, .db-wal).',
  WalletBackupOK: 'OK',
  WalletBackupAgentUnavailable: 'Agent is not available. Please restart the app.',
  WalletBackupAgentInitializing: 'Agent is still initializing. Please wait and try again.',
  WalletBackupRestartIos: 'Please swipe this app closed from the App Switcher and reopen it to try again.',
  WalletBackupRestartAndroid: 'The app will close now. Please reopen it to try again.',
}

// Lines on the Import screen itself, before any tap.
const IMPORT_SCREEN = [
  'ImportWalletDescription',
  'ImportWalletSelectFile',
  'ImportWalletNoFileSelected',
  'ImportWalletFileHelp',
  'ImportWalletPasswordLabel',
  'ImportWalletReplaceWarning',
  'ImportWalletConfirm',
  'ImportWalletPasswordHint',
]

const file = (name: string) => ({ name, uri: `file:///picked/${name}` })
const ALL_THREE = [file('wallet.db'), file('wallet.db-shm'), file('wallet.db-wal')]

const renderImport = () =>
  render(
    <BasicAppContext>
      <ImportWallet navigation={{}} />
    </BasicAppContext>
  )

const renderedText = (tree: ReturnType<typeof render>) => {
  const out: string[] = []
  const walk = (node: any) => {
    if (node == null) return
    if (typeof node === 'string') return out.push(node)
    if (Array.isArray(node)) return node.forEach(walk)
    if (node.props?.placeholder) out.push(node.props.placeholder)
    walk(node.children)
  }
  walk(tree.toJSON())
  return out
}

const lastAlert = () => {
  const calls = (Alert.alert as jest.Mock).mock.calls
  return calls[calls.length - 1] as [string, string, any[] | undefined, { cancelable?: boolean } | undefined]
}
const alertCount = () => (Alert.alert as jest.Mock).mock.calls.length
// Press the last alert's first button, and let what it starts finish.
const pressFirstButton = async () => {
  const [, , buttons] = lastAlert()
  await act(async () => {
    await buttons?.[0].onPress()
    await new Promise((resolve) => setImmediate(resolve))
  })
}
// Everything written to the app's log and to the console, as text.
const logged = () =>
  JSON.stringify([
    ...mockAgentLogger.warn.mock.calls,
    ...mockAgentLogger.error.mock.calls,
    ...(console.error as jest.Mock).mock.calls, // eslint-disable-line no-console
  ])
const buttonTexts = (buttons?: any[]) => (buttons ?? []).map((b) => b.text)

// Type a matching password on Export and tap Export: the alert it ends on is the last one.
const exportWithPassword = async () => {
  const tree = render(<ExportWallet navigation={{}} />)
  fireEvent.changeText(tree.getByTestId(testIdWithKey('ExportPassword')), 'pass phrase')
  fireEvent.changeText(tree.getByTestId(testIdWithKey('ExportPasswordConfirm')), 'pass phrase')
  await act(async () => {
    fireEvent.press(tree.getByTestId(testIdWithKey('ExportButton')))
  })
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
}

// Choose the three files and a password, then tap Import: the confirmation alert is the last one.
const upToConfirm = async (renderScreen: () => ReturnType<typeof render> = renderImport) => {
  pickMock.mockResolvedValue(ALL_THREE)
  const tree = renderScreen()
  await act(async () => {
    fireEvent.press(tree.getByText(s('ImportWalletNoFileSelected')))
  })
  await waitFor(() => expect(tree.getByText('wallet.db')).toBeTruthy())
  fireEvent.changeText(tree.getByTestId(testIdWithKey('ImportPassword')), 'pass phrase')
  fireEvent.press(tree.getByTestId(testIdWithKey('ImportButton')))
  return tree
}

const pressImportInConfirm = async () => {
  const [, , buttons] = lastAlert()
  await act(async () => {
    await buttons?.[1].onPress()
  })
}

beforeAll(async () => {
  await i18n.init({ lng: 'en', fallbackLng: 'en', resources: translationResources })
  mockT = (key, options) => i18n.t(key, options) as string
})

beforeEach(() => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  jest.spyOn(console, 'error').mockImplementation(() => null)
  forgetWalletWaitingToBePutBack()
  mockAgentLogger = { warn: jest.fn(), error: jest.fn() }
  mockAgent = {
    isInitialized: true,
    config: { logger: mockAgentLogger },
    // An import sets the open store aside first, under a key made for it, and shuts the agent down.
    kms: { randomBytes: jest.fn(({ length }: { length: number }) => new Uint8Array(length).fill(7)) },
    shutdown: jest.fn(async () => undefined),
    modules: {
      askar: {
        isStoreOpen: true,
        deleteStore: jest.fn(async () => undefined),
        importStore: jest.fn(async () => undefined),
        exportStore: jest.fn(async () => undefined),
      },
    },
  }
})

afterEach(() => {
  jest.clearAllMocks()
  jest.restoreAllMocks()
})

test('English reads word for word as the screens did before their strings moved to keys', async () => {
  await i18n.changeLanguage('en')
  for (const [key, english] of Object.entries(ENGLISH_BEFORE)) expect([key, s(key)]).toEqual([key, english])
})

describe.each(['en', 'fr', 'pt-BR'])('the backup screens in %s', (lng) => {
  beforeAll(async () => {
    await i18n.changeLanguage(lng)
  })

  test('the Import screen shows every line in this language, and no English line from before', () => {
    const tree = renderImport()
    for (const key of IMPORT_SCREEN) expect(tree.getByText(s(key))).toBeTruthy()
    expect(tree.getByPlaceholderText(s('ImportWalletPasswordPlaceholder'))).toBeTruthy()

    if (lng !== 'en') {
      const english = new Set(Object.values(ENGLISH_BEFORE).filter((v) => v !== 'OK'))
      const leftover = renderedText(tree).filter((line) => english.has(line))
      expect(leftover).toEqual([])
      for (const key of IMPORT_SCREEN) {
        expect([key, s(key)]).not.toEqual([key, (translationResources.en.translation as any).Settings[key]])
      }
    }
  })

  test('choosing the files and tapping Import asks for confirmation in this language', async () => {
    await upToConfirm()
    const [title, message, buttons] = lastAlert()
    expect([title, message]).toEqual([s('ImportWalletConfirmTitle'), s('ImportWalletConfirmMessage')])
    expect(buttonTexts(buttons)).toEqual([tr('Global.Cancel'), s('ImportWalletConfirm')])
  })

  test('a finished import says so, and how to reopen, in this language', async () => {
    await upToConfirm()
    await pressImportInConfirm()
    const [title, message, buttons, options] = lastAlert()
    expect([title, message]).toEqual([tr('Global.Success'), s('ImportWalletImportedIos')])
    expect(buttonTexts(buttons)).toEqual([s('WalletBackupOK')])
    expect(options).toEqual({ cancelable: false })
    // The agent behind the screen is shut down by then, and the store was set aside before that.
    expect(mockAgent.shutdown).toHaveBeenCalledTimes(1)
    expect(mockAgent.modules.askar.exportStore.mock.invocationCallOrder[0]).toBeLessThan(
      mockAgent.shutdown.mock.invocationCallOrder[0]
    )
  })

  test('after an import the app has to be started again: on iOS the message stays until the app is closed', async () => {
    await upToConfirm()
    await pressImportInConfirm()
    const shown = lastAlert().slice(0, 2)
    for (let i = 0; i < 3; i++) {
      const before = alertCount()
      await pressFirstButton()
      expect(alertCount()).toBe(before + 1)
      expect(lastAlert().slice(0, 2)).toEqual(shown)
    }
  })

  test('on Android the app closes at OK, after a finished import and after a failed one', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined)
    try {
      await upToConfirm()
      await pressImportInConfirm()
      expect(lastAlert().slice(0, 2)).toEqual([tr('Global.Success'), s('ImportWalletImportedAndroid')])
      const before = alertCount()
      await pressFirstButton()
      expect(exit).toHaveBeenCalledTimes(1)
      expect(alertCount()).toBe(before)
    } finally {
      os.restore()
      exit.mockRestore()
    }
  })

  test('a wrong password is explained, then the restart, in this language', async () => {
    // The backup's import fails; putting the wallet back, the same call, then works.
    mockAgent.modules.askar.importStore.mockRejectedValueOnce(new Error('WalletInvalidKeyError: invalid key'))
    await upToConfirm()
    await pressImportInConfirm()
    const [title, message, buttons, options] = lastAlert()
    expect(title).toBe(tr('Error.Problem'))
    expect(message).toBe(`${s('ImportWalletErrorBadPassword')}\n\n${s('WalletBackupRestartIos')}`)
    expect(buttonTexts(buttons)).toEqual([s('WalletBackupOK')])
    expect(options).toEqual({ cancelable: false })
    // It stays until the app is closed: the agent is shut down.
    const before = alertCount()
    await pressFirstButton()
    expect(alertCount()).toBe(before + 1)
    expect(lastAlert()[1]).toBe(message)
  })

  test("what is logged of a failed import is the error's name, not its text", async () => {
    mockAgent.modules.askar.importStore.mockRejectedValueOnce(new Error('invalid key for /private/path/wallet.db'))
    await upToConfirm()
    await pressImportInConfirm()
    expect(mockAgentLogger.warn).toHaveBeenCalledTimes(1)
    expect(logged()).toContain('Error')
    expect(logged()).not.toContain('/private/path')
    expect(logged()).not.toContain('invalid key')
  })

  test("the copy's key is asked of the key service, 32 bytes, and is not the password nor in anything logged", async () => {
    mockAgent.modules.askar.importStore.mockRejectedValue(new Error('disk I/O error'))
    await upToConfirm()
    await pressImportInConfirm()
    expect(mockAgent.kms.randomBytes).toHaveBeenCalledTimes(1)
    expect(mockAgent.kms.randomBytes).toHaveBeenCalledWith({ length: 32 })
    const key = mockAgent.modules.askar.exportStore.mock.calls[0][0].exportToStore.key
    expect(key).toBe(TypedArrayEncoder.toBase58(new Uint8Array(32).fill(7)))
    expect(key).not.toBe('pass phrase')
    expect(logged()).not.toContain(key)
    expect(logged()).not.toContain('pass phrase')
    expect(JSON.stringify((Alert.alert as jest.Mock).mock.calls)).not.toContain(key)
  })

  test('an error text with quotes and slashes reaches the alert as it was, not escaped', async () => {
    mockAgent.modules.askar.importStore.mockRejectedValueOnce(new Error(`can't open "/a/b" <x> & y`))
    await upToConfirm()
    await pressImportInConfirm()
    expect(lastAlert()[1]).toBe(`can't open "/a/b" <x> & y\n\n${s('WalletBackupRestartIos')}`)
  })

  test('the import fails and the wallet cannot be put back: both are said, no restart is asked, and trying again is offered', async () => {
    // The backup's import fails, and so do both tries of putting the wallet back.
    mockAgent.modules.askar.importStore
      .mockRejectedValueOnce(new Error('WalletInvalidKeyError: invalid key'))
      .mockRejectedValueOnce(new Error('disk I/O error'))
      .mockRejectedValueOnce(new Error('disk I/O error'))
    await upToConfirm()
    await pressImportInConfirm()
    const [title, message, buttons, options] = lastAlert()
    expect(title).toBe(tr('Error.Problem'))
    expect(message).toBe(`${s('ImportWalletErrorBadPassword')}\n\ndisk I/O error`)
    expect(message).not.toContain(s('WalletBackupRestartIos'))
    expect(buttonTexts(buttons)).toEqual([tr('Global.TryAgain')])
    expect(options).toEqual({ cancelable: false })
    expect(walletWaitsToBePutBack()).toBe(true)
    expect(mockAgentLogger.error).toHaveBeenCalledTimes(1)
    expect(logged()).not.toContain('disk I/O error')
    expect(logged()).not.toContain('invalid key')

    // Trying again fails too: the same is said again, and the wallet still waits.
    mockAgent.modules.askar.importStore
      .mockRejectedValueOnce(new Error('disk I/O error'))
      .mockRejectedValueOnce(new Error('disk is full'))
    await pressFirstButton()
    expect(lastAlert()[1]).toBe(`${s('ImportWalletErrorBadPassword')}\n\ndisk is full`)
    expect(buttonTexts(lastAlert()[2])).toEqual([tr('Global.TryAgain')])
    expect(walletWaitsToBePutBack()).toBe(true)

    // Trying again works: the wallet is as it was, and now the restart is asked.
    await pressFirstButton()
    expect(lastAlert()[1]).toBe(`${s('ImportWalletErrorBadPassword')}\n\n${s('WalletBackupRestartIos')}`)
    expect(buttonTexts(lastAlert()[2])).toEqual([s('WalletBackupOK')])
    expect(walletWaitsToBePutBack()).toBe(false)
  })

  test('"Try again" itself throws: the alert comes back with what was thrown, and trying again is still offered', async () => {
    mockAgent.modules.askar.importStore.mockRejectedValue(new Error('disk I/O error'))
    await upToConfirm()
    await pressImportInConfirm()
    const retry = jest.spyOn(walletImport, 'retryWalletPutBack').mockRejectedValueOnce(new Error('could not even try'))
    const before = alertCount()
    await pressFirstButton()
    expect(retry).toHaveBeenCalledTimes(1)
    expect(alertCount()).toBe(before + 1)
    expect(lastAlert()[1]).toBe('disk I/O error\n\ncould not even try')
    expect(buttonTexts(lastAlert()[2])).toEqual([tr('Global.TryAgain')])
    retry.mockRestore()
  })

  test('something throws while a wallet waits to be put back: no restart is asked, and trying again is offered', async () => {
    mockAgent.modules.askar.importStore.mockRejectedValue(new Error('disk I/O error'))
    const tree = await upToConfirm()
    await pressImportInConfirm()
    expect(walletWaitsToBePutBack()).toBe(true)
    // Import is pressed again, and this time the agent cannot even be asked for its store.
    Object.defineProperty(mockAgent.modules, 'askar', {
      get: () => {
        throw new Error('the agent is gone')
      },
    })
    fireEvent.press(tree.getByTestId(testIdWithKey('ImportButton')))
    await pressImportInConfirm()
    const [title, message, buttons] = lastAlert()
    expect(title).toBe(tr('Error.Problem'))
    expect(message).not.toContain(s('WalletBackupRestartIos'))
    expect(message).toContain('the agent is gone')
    expect(buttonTexts(buttons)).toEqual([tr('Global.TryAgain')])
  })

  test('Import pressed twice: one confirmation is asked, and pressed again while importing, none', async () => {
    const tree = await upToConfirm()
    const asked = alertCount()
    fireEvent.press(tree.getByTestId(testIdWithKey('ImportButton')))
    fireEvent.press(tree.getByTestId(testIdWithKey('ImportButton')))
    // CONTROL: the first press did ask.
    expect(lastAlert()[0]).toBe(s('ImportWalletConfirmTitle'))
    expect(alertCount()).toBe(asked)

    // The import is held while it sets the store aside; the confirmation's button pressed twice runs it once.
    const held = { remove: jest.fn() }
    const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue(held as never)
    let letGo: () => void = () => undefined
    mockAgent.modules.askar.exportStore.mockImplementationOnce(() => new Promise<void>((resolve) => (letGo = resolve)))
    const [, , buttons] = lastAlert()
    let first: Promise<unknown> = Promise.resolve()
    await act(async () => {
      first = buttons?.[1].onPress()
      await buttons?.[1].onPress()
      await new Promise((resolve) => setImmediate(resolve))
    })
    const whileRunning = alertCount()
    fireEvent.press(tree.getByTestId(testIdWithKey('ImportButton')))
    expect(alertCount()).toBe(whileRunning)
    // While it runs, Android's back button is held: the screen is not left by it.
    const holds = back.mock.calls.filter(([event]) => event === 'hardwareBackPress')
    expect(holds).toHaveLength(1)
    expect(holds[0][1]()).toBe(true)
    expect(held.remove).not.toHaveBeenCalled()
    await act(async () => {
      letGo()
      await first
    })
    expect(held.remove).toHaveBeenCalledTimes(1)
    back.mockRestore()
    expect(mockAgent.modules.askar.exportStore).toHaveBeenCalledTimes(1)
    expect(mockAgent.modules.askar.importStore).toHaveBeenCalledTimes(1)
    expect(lastAlert().slice(0, 2)).toEqual([tr('Global.Success'), s('ImportWalletImportedIos')])
  })

  test('the screen is opened again while an import runs: it shows as importing, nothing can be pressed, and it clears when that import ends', async () => {
    let letGo: () => void = () => undefined
    mockAgent.modules.askar.exportStore.mockImplementationOnce(() => new Promise<void>((resolve) => (letGo = resolve)))
    await upToConfirm()
    let first: Promise<unknown> = Promise.resolve()
    await act(async () => {
      first = lastAlert()[2]?.[1].onPress()
      await new Promise((resolve) => setImmediate(resolve))
    })
    expect(walletImport.walletImportUnderWay()).toBe(true)

    // The person left the screen and came back: a new one, which did not start that import.
    pickMock.mockClear()
    const again = renderImport()
    await act(async () => undefined)
    const button = again.getByTestId(testIdWithKey('ImportButton'))
    // The label, after the spinner's own glyph.
    expect(button).toHaveTextContent(s('ImportWalletImporting'), { exact: false })
    expect(button.props.accessibilityState?.disabled).toBe(true)
    const row = again.getByTestId(testIdWithKey('ImportSelectFile'))
    expect(row.props.accessibilityState?.disabled).toBe(true)
    const asked = alertCount()
    fireEvent.press(row)
    fireEvent.press(button)
    await act(async () => undefined)
    expect(pickMock).not.toHaveBeenCalled()
    expect(alertCount()).toBe(asked)
    // Each of the two holds stands on its own. The controls are disabled as controls, not only described so:
    const pressable = (key: string) =>
      again.UNSAFE_getAllByProps({ testID: testIdWithKey(key) }).filter((e) => typeof e.props.onPress === 'function')
    for (const key of ['ImportSelectFile', 'ImportButton'])
      expect([key, pressable(key).some((e) => e.props.disabled === true)]).toEqual([key, true])
    // and their handlers refuse by themselves, called past the disabled control.
    await act(async () => {
      for (const key of ['ImportSelectFile', 'ImportButton']) for (const e of pressable(key)) await e.props.onPress()
    })
    expect(pickMock).not.toHaveBeenCalled()
    expect(alertCount()).toBe(asked)

    await act(async () => {
      letGo()
      await first
      await new Promise((resolve) => setImmediate(resolve))
    })
    // That import has returned: this screen is as a screen just opened.
    expect(again.getByTestId(testIdWithKey('ImportButton'))).toHaveTextContent(s('ImportWalletConfirm'))
    expect(again.getByTestId(testIdWithKey('ImportSelectFile')).props.accessibilityState?.disabled).toBe(false)
  })

  test('CONTROL: opened with no import running, the file row can be pressed and the button says Import', async () => {
    pickMock.mockResolvedValue(ALL_THREE)
    const tree = renderImport()
    await act(async () => undefined)
    expect(tree.getByTestId(testIdWithKey('ImportButton'))).toHaveTextContent(s('ImportWalletConfirm'))
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('ImportSelectFile')))
    })
    expect(pickMock).toHaveBeenCalledTimes(1)
  })

  test("while this screen's own import runs, the file row does nothing", async () => {
    let letGo: () => void = () => undefined
    mockAgent.modules.askar.exportStore.mockImplementationOnce(() => new Promise<void>((resolve) => (letGo = resolve)))
    const tree = await upToConfirm()
    let first: Promise<unknown> = Promise.resolve()
    await act(async () => {
      first = lastAlert()[2]?.[1].onPress()
      await new Promise((resolve) => setImmediate(resolve))
    })
    pickMock.mockClear()
    const row = tree.getByTestId(testIdWithKey('ImportSelectFile'))
    expect(row.props.accessibilityState?.disabled).toBe(true)
    fireEvent.press(row)
    await act(async () => undefined)
    expect(pickMock).not.toHaveBeenCalled()
    await act(async () => {
      letGo()
      await first
    })
  })

  test('a confirmation that was cancelled, or dismissed, lets Import ask again', async () => {
    const tree = await upToConfirm()
    for (const answer of ['cancel', 'dismiss'] as const) {
      const [, , buttons, options] = lastAlert() as unknown as [string, string, any[], { onDismiss?: () => void }]
      if (answer === 'cancel') buttons[0].onPress()
      else options.onDismiss?.()
      const before = alertCount()
      fireEvent.press(tree.getByTestId(testIdWithKey('ImportButton')))
      expect(alertCount()).toBe(before + 1)
    }
  })

  test('the open wallet cannot be set aside: the import does not start, and no restart is asked', async () => {
    mockAgent.modules.askar.exportStore.mockRejectedValueOnce(new Error('no space left on device'))
    await upToConfirm()
    await pressImportInConfirm()
    const [title, message, buttons] = lastAlert()
    expect([title, message]).toEqual([tr('Error.Problem'), 'no space left on device'])
    expect(buttons).toBeUndefined()
    expect(mockAgent.shutdown).not.toHaveBeenCalled()
    expect(mockAgent.modules.askar.deleteStore).not.toHaveBeenCalled()
    expect(mockAgent.modules.askar.importStore).not.toHaveBeenCalled()
    expect(logged()).not.toContain('no space left')
  })

  test("something unforeseen throws: the error's words are shown, and only its name is logged", async () => {
    Object.defineProperty(mockAgent.modules, 'askar', {
      get: () => {
        throw new TypeError('not readable at /private/path/wallet.db')
      },
    })
    await upToConfirm()
    await pressImportInConfirm()
    const [title, message] = lastAlert()
    expect(title).toBe(tr('Error.Problem'))
    expect(message).toBe(`not readable at /private/path/wallet.db\n\n${s('WalletBackupRestartIos')}`)
    expect(logged()).toContain('TypeError')
    expect(logged()).not.toContain('/private/path')
  })

  test("the copy's key cannot be made: the same, with nothing touched and no restart asked", async () => {
    mockAgent.kms.randomBytes.mockImplementationOnce(() => {
      throw new Error('no random source')
    })
    await upToConfirm()
    await pressImportInConfirm()
    const [title, message, buttons] = lastAlert()
    expect([title, message]).toEqual([tr('Error.Problem'), 'no random source'])
    expect(buttons).toBeUndefined()
    expect(mockAgent.shutdown).not.toHaveBeenCalled()
    expect(mockAgent.modules.askar.deleteStore).not.toHaveBeenCalled()
  })

  test('with no agent, Import says so in this language', async () => {
    mockAgent = undefined
    await upToConfirm()
    await pressImportInConfirm()
    expect(lastAlert().slice(0, 2)).toEqual([tr('Error.Problem'), s('WalletBackupAgentUnavailable')])
  })

  test('only the .db file chosen: the warning and its buttons are in this language', async () => {
    pickMock.mockResolvedValue([file('wallet.db')])
    const tree = renderImport()
    await act(async () => {
      fireEvent.press(tree.getByText(s('ImportWalletNoFileSelected')))
    })
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
    const [title, message, buttons] = lastAlert()
    expect([title, message]).toEqual([s('ImportWalletWalMissingTitle'), s('ImportWalletWalMissing')])
    expect(buttonTexts(buttons)).toEqual([tr('Global.Cancel'), s('ImportWalletContinueAnyway')])
  })

  test('a file that is not a backup is refused in this language', async () => {
    pickMock.mockResolvedValue([file('notes.txt')])
    const tree = renderImport()
    await act(async () => {
      fireEvent.press(tree.getByText(s('ImportWalletNoFileSelected')))
    })
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
    const [title, message, buttons] = lastAlert()
    expect([title, message]).toEqual([s('ImportWalletInvalidFileTitle'), s('ImportWalletInvalidFile')])
    expect(buttonTexts(buttons)).toEqual([s('WalletBackupOK')])
  })

  test('a picker error is reported in this language', async () => {
    pickMock.mockRejectedValue(Object.assign(new Error('bad'), { code: 'INVALID_DATA_RETURNED' }))
    const tree = renderImport()
    await act(async () => {
      fireEvent.press(tree.getByText(s('ImportWalletNoFileSelected')))
    })
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
    expect(lastAlert().slice(0, 2)).toEqual([s('ImportWalletPickErrorTitle'), s('ImportWalletPickError')])
  })

  test("Export's share alert button is in this language", async () => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction })
    await exportWithPassword()
    expect(buttonTexts(lastAlert()[2])).toEqual([s('WalletBackupOK')])
  })

  test('with no agent, Export says so in this language', async () => {
    mockAgent = undefined
    await exportWithPassword()
    expect(lastAlert().slice(0, 2)).toEqual([tr('Error.Problem'), s('WalletBackupAgentUnavailable')])
  })

  test('with the agent still starting, Export says so in this language', async () => {
    mockAgent.isInitialized = false
    await exportWithPassword()
    expect(lastAlert().slice(0, 2)).toEqual([tr('Error.Problem'), s('WalletBackupAgentInitializing')])
  })

  test('on Android, the Downloads message counts the files in this language', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      ;(RNFS.exists as jest.Mock).mockResolvedValue(true)
      await exportWithPassword()
      const [title, message, buttons] = lastAlert()
      expect(title).toBe(tr('Global.Success'))
      expect(message).toBe(tr('Settings.ExportWalletSavedToDownloads', { fileCount: 3 }))
      expect(message).not.toContain('{{')
      expect(buttonTexts(buttons)).toEqual([s('WalletBackupOK')])
    } finally {
      os.restore()
      ;(RNFS.exists as jest.Mock).mockImplementation(async () => false)
    }
  })
})

// An import that ends while the app is in the background: on Android an alert raised then is dropped, so the outcome
// waits for the app to come back, and is shown then.
describe('the outcome of an import that ends while the app is away', () => {
  /**
   * The app in the background, as on a phone: currentState reads 'background' (the test setup gives a mock function
   * there), and a listener that is removed hears nothing more. `comeBack` sends a state to the listeners still there.
   */
  const away = () => {
    const before = Object.getOwnPropertyDescriptor(AppState, 'currentState')
    Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true, writable: true })
    const listeners = new Set<(next: string) => void>()
    const add = jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, listener: any) => {
      if (type === 'change') listeners.add(listener)
      return { remove: () => listeners.delete(listener) }
    }) as any)
    return {
      comeBack: (state: string) => act(() => [...listeners].forEach((l) => l(state))),
      listening: () => listeners.size,
      restore: () => {
        if (before) Object.defineProperty(AppState, 'currentState', before)
        add.mockRestore()
      },
    }
  }
  const whileAway = async (run: (app: ReturnType<typeof away>) => Promise<void>) => {
    const app = away()
    try {
      await run(app)
    } finally {
      app.restore()
    }
  }

  test('a finished import: the alert waits for the app to come back, is shown once, and stops listening', () =>
    whileAway(async (app) => {
      await upToConfirm()
      const asked = alertCount()
      await pressImportInConfirm()
      expect(alertCount()).toBe(asked)
      // Still away: nothing yet.
      app.comeBack('inactive')
      expect(alertCount()).toBe(asked)
      app.comeBack('active')
      expect(alertCount()).toBe(asked + 1)
      expect(lastAlert()[0]).toBe(tr('Global.Success'))
      // Back again later: the alert is not shown a second time, and nothing is left listening.
      app.comeBack('active')
      expect(alertCount()).toBe(asked + 1)
      expect(app.listening()).toBe(0)
    }))

  test('an import that could not start: the same, with its own words', () =>
    whileAway(async (app) => {
      mockAgent.modules.askar.exportStore.mockRejectedValueOnce(new Error('no space left on device'))
      await upToConfirm()
      const asked = alertCount()
      await pressImportInConfirm()
      expect(alertCount()).toBe(asked)
      app.comeBack('active')
      expect(alertCount()).toBe(asked + 1)
      expect(lastAlert()[0]).toBe(tr('Error.Problem'))
    }))

  test('the wallet could not be put back: that alert waits too, with "Try again"', () =>
    whileAway(async (app) => {
      mockAgent.modules.askar.importStore
        .mockRejectedValueOnce(new Error('WalletInvalidKeyError: invalid key'))
        .mockRejectedValueOnce(new Error('disk I/O error'))
        .mockRejectedValueOnce(new Error('disk I/O error'))
      await upToConfirm()
      const asked = alertCount()
      await pressImportInConfirm()
      expect(walletWaitsToBePutBack()).toBe(true)
      expect(alertCount()).toBe(asked)
      app.comeBack('active')
      expect(alertCount()).toBe(asked + 1)
      expect(buttonTexts(lastAlert()[2])).toEqual([tr('Global.TryAgain')])
    }))

  test('CONTROL: with the app in front, it is shown at once', async () => {
    await upToConfirm()
    const asked = alertCount()
    await pressImportInConfirm()
    expect(alertCount()).toBe(asked + 1)
    expect(lastAlert()[0]).toBe(tr('Global.Success'))
  })
})

// The import stops the app's message pickup (TOKENS.UTIL_MESSAGE_PICKUP) before the agent is shut down: the app's own
// pickup timers are not the agent's, and its shutdown does not stop them.
describe("the import stops the app's pickup before the agent is shut down", () => {
  const withLifecycle = (lifecycle: object) => () =>
    render(
      <BasicAppContext configure={(c) => c.container.registerInstance(TOKENS.UTIL_MESSAGE_PICKUP, lifecycle as any)}>
        <ImportWallet navigation={{}} />
      </BasicAppContext>
    )

  test("through the lifecycle's wallet-import step, and before the shutdown", async () => {
    const order: string[] = []
    const lifecycle = {
      onBackground: jest.fn(async () => void order.push('background')),
      onForeground: jest.fn(async () => undefined),
      onWalletReplace: jest.fn(async () => void order.push('stop pickup')),
    }
    mockAgent.shutdown = jest.fn(async () => void order.push('shutdown'))
    await upToConfirm(withLifecycle(lifecycle))
    await pressImportInConfirm()
    expect(order).toEqual(['stop pickup', 'shutdown'])
    expect(lifecycle.onWalletReplace).toHaveBeenCalledWith(mockAgent)
  })

  test('CONTROL: a lifecycle with no wallet-import step is stopped as for the background', async () => {
    const order: string[] = []
    const lifecycle = {
      onBackground: jest.fn(async () => void order.push('background')),
      onForeground: jest.fn(async () => undefined),
    }
    mockAgent.shutdown = jest.fn(async () => void order.push('shutdown'))
    await upToConfirm(withLifecycle(lifecycle))
    await pressImportInConfirm()
    expect(order).toEqual(['background', 'shutdown'])
  })
})

// After an import, Android's exitApp only moves the app to the back: its JavaScript stays alive and resumes this screen
// with no PIN, over the agent the import shut down. Where the app can restart its JavaScript (TOKENS.UTIL_RESTART_APP,
// HotUpdater's reload in the app), OK restarts it instead, so the PIN and the wallet now in place come next.
describe('on Android, OK after an import restarts the app where it can', () => {
  const renderWithRestart = (restart: () => Promise<void>) => () =>
    render(
      <BasicAppContext configure={(c) => c.container.registerInstance(TOKENS.UTIL_RESTART_APP, restart)}>
        <ImportWallet navigation={{}} />
      </BasicAppContext>
    )
  const onAndroid = async (run: (exit: jest.SpyInstance) => Promise<void>) => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined)
    try {
      await run(exit)
    } finally {
      os.restore()
      exit.mockRestore()
    }
  }

  test('after a finished import: OK restarts, once, and does not only move the app to the back', () =>
    onAndroid(async (exit) => {
      const restart = jest.fn(async () => undefined)
      await upToConfirm(renderWithRestart(restart))
      await pressImportInConfirm()
      expect(lastAlert().slice(0, 2)).toEqual([tr('Global.Success'), s('ImportWalletImportedAndroid')])
      // Nothing restarts before the person has read the alert.
      expect(restart).not.toHaveBeenCalled()
      const before = alertCount()
      await pressFirstButton()
      expect(restart).toHaveBeenCalledTimes(1)
      expect(exit).not.toHaveBeenCalled()
      expect(alertCount()).toBe(before)
    }))

  test('after a failed import that was put back: OK restarts too, and the wallet as it was comes back with the PIN', () =>
    onAndroid(async (exit) => {
      mockAgent.modules.askar.importStore.mockRejectedValueOnce(new Error('WalletInvalidKeyError: invalid key'))
      const restart = jest.fn(async () => undefined)
      await upToConfirm(renderWithRestart(restart))
      await pressImportInConfirm()
      expect(lastAlert()[1]).toBe(`${s('ImportWalletErrorBadPassword')}\n\n${s('WalletBackupRestartAndroid')}`)
      await pressFirstButton()
      expect(restart).toHaveBeenCalledTimes(1)
      expect(exit).not.toHaveBeenCalled()
    }))

  test('a restart that fails leaves as before', () =>
    onAndroid(async (exit) => {
      const restart = jest.fn(async () => {
        throw new Error('no process restart')
      })
      await upToConfirm(renderWithRestart(restart))
      await pressImportInConfirm()
      await pressFirstButton()
      expect(restart).toHaveBeenCalledTimes(1)
      expect(exit).toHaveBeenCalledTimes(1)
    }))

  test('CONTROL: with no restart registered, OK leaves as before (the test app registers none)', () =>
    onAndroid(async (exit) => {
      await upToConfirm()
      await pressImportInConfirm()
      await pressFirstButton()
      expect(exit).toHaveBeenCalledTimes(1)
    }))

  test('CONTROL: on iOS a registered restart is not used; the message stays until the app is closed, as its words say', async () => {
    const restart = jest.fn(async () => undefined)
    await upToConfirm(renderWithRestart(restart))
    await pressImportInConfirm()
    const shown = lastAlert().slice(0, 2)
    const before = alertCount()
    await pressFirstButton()
    expect(restart).not.toHaveBeenCalled()
    expect(alertCount()).toBe(before + 1)
    expect(lastAlert().slice(0, 2)).toEqual(shown)
  })
})
