/**
 * The app's start screen and the agent start it is given: when it starts, what it shows when a start is refused,
 * and that Retry starts again (a refused start is not an end).
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import Splash from '../Splash'

const mockPhone = {
  state: { authentication: { didAuthenticate: false } },
  walletSecret: { id: 'wallet', key: 'key', salt: 'salt' } as { id: string; key: string; salt: string } | undefined,
}

jest.mock('@bifold/core', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- a mock factory cannot use this file's imports
  const ReactInFactory = require('react')
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Text, TouchableOpacity, View } = require('react-native')
  class BifoldError extends Error {
    public cause?: unknown
    public title: string
    public description: string
    public code: number
    public constructor(heading: string, body: string, message: string, number: number) {
      super(message)
      this.title = heading
      this.description = body
      this.code = number
    }
  }
  // The error card: its words, its raw text when it is given one, and its Retry.
  const InfoBox = (props: {
    title: string
    description: string
    message?: string
    onCallToActionPressed: () => void
  }) =>
    ReactInFactory.createElement(
      View,
      { testID: 'StartFailed' },
      ReactInFactory.createElement(Text, { testID: 'StartFailedTitle' }, props.title),
      ReactInFactory.createElement(Text, { testID: 'StartFailedBody' }, props.description),
      props.message === undefined
        ? null
        : ReactInFactory.createElement(Text, { testID: 'StartFailedRawText' }, props.message),
      ReactInFactory.createElement(TouchableOpacity, { testID: 'StartRetry', onPress: props.onCallToActionPressed })
    )
  // The same objects at every render, as the app's own are: the screen starts again whenever one of them changes.
  const services = [undefined, { checkForUpdates: async () => undefined }, {}]
  const theme = {
    ColorPalette: { semantic: { success: 'green' }, grayscale: { white: 'white' }, brand: { headerText: 'white' } },
    TextTheme: { normal: { fontFamily: 'sans' } },
    GradientTheme: undefined,
  }
  return {
    BifoldError,
    InfoBox,
    InfoBoxType: { Error: 'error' },
    TOKENS: { UTIL_LOGGER: 'logger', UTIL_OCA_RESOLVER: 'oca', CONFIG: 'config' },
    testIdWithKey: (key: string) => key,
    useAuth: () => ({ walletSecret: mockPhone.walletSecret }),
    useServices: () => services,
    useStore: () => [mockPhone.state],
    useTheme: () => theme,
  }
})
jest.mock('react-i18next', () => {
  const translation = { t: (key: string) => key }
  return { useTranslation: () => translation }
})
jest.mock('react-native-linear-gradient', () => 'LinearGradient')
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }))
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon')
jest.mock('@assets/img/Keyring_Logo_White.svg', () => ({ __esModule: true, default: 'KeyringLogo' }))
jest.mock('@/utils/logger', () => ({ reportProblem: jest.fn() }))
jest.mock('@/store', () => ({}))

const flush = () => act(async () => void (await new Promise((resolve) => setImmediate(resolve))))
const named = (name: string, message = name) => Object.assign(new Error(message), { name })
/** The text of one of the card's lines. */
const textOf = (view: ReturnType<typeof render>, testID: string) => String(view.getByTestId(testID).props.children)

beforeEach(() => {
  mockPhone.state = { authentication: { didAuthenticate: false } }
  mockPhone.walletSecret = { id: 'wallet', key: 'key', salt: 'salt' }
})

describe("the app's start screen", () => {
  it('nobody is authenticated: it starts nothing; CONTROL: authenticated, it starts once, with the key in memory', async () => {
    const start = jest.fn(async () => undefined)
    const view = render(<Splash initializeAgent={start} />)
    await flush()
    expect(start).not.toHaveBeenCalled()
    mockPhone.state = { authentication: { didAuthenticate: true } }
    view.rerender(<Splash initializeAgent={start} />)
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start).toHaveBeenCalledWith(mockPhone.walletSecret)
    expect(view.queryByTestId('StartFailed')).toBeNull()
  })

  it('a start refused because the saved settings were not read: a card with Retry, and Retry starts again', async () => {
    mockPhone.state = { authentication: { didAuthenticate: true } }
    const start = jest
      .fn<Promise<void>, [unknown]>()
      .mockRejectedValueOnce(named('WalletStartTooEarlyError', 'The saved settings have not been read yet'))
      .mockResolvedValue(undefined)
    const view = render(<Splash initializeAgent={start} />)
    await waitFor(() => expect(view.getByTestId('StartFailed')).toBeTruthy())
    expect(start).toHaveBeenCalledTimes(1)
    // The general words, with the error's own text one tap away, as for any other failed start.
    expect(textOf(view, 'StartFailedTitle')).toBe('Error.Title2026')
    fireEvent.press(view.getByTestId('StartRetry'))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
    await flush()
    // The second start got through: the card is gone.
    expect(view.queryByTestId('StartFailed')).toBeNull()
  })

  it('the wallet store is missing after setup: the words the PIN screen shows for it, no raw text, and Retry', async () => {
    mockPhone.state = { authentication: { didAuthenticate: true } }
    const start = jest.fn(async () => {
      throw named('WalletStoreMissingError', 'no such store')
    })
    const view = render(<Splash initializeAgent={start} />)
    await waitFor(() => expect(view.getByTestId('StartFailed')).toBeTruthy())
    expect(textOf(view, 'StartFailedTitle')).toBe('Error.Title1041')
    expect(textOf(view, 'StartFailedBody')).toBe('Error.Message1041')
    expect(view.queryByTestId('StartFailedRawText')).toBeNull()
    // Retry starts again, and the same card comes back: nothing gives in at a second try.
    fireEvent.press(view.getByTestId('StartRetry'))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(textOf(view, 'StartFailedTitle')).toBe('Error.Title1041'))
  })

  it('CONTROL: another failure shows the general words, with its own text', async () => {
    mockPhone.state = { authentication: { didAuthenticate: true } }
    const start = jest.fn(async () => {
      throw new Error('a module did not start')
    })
    const view = render(<Splash initializeAgent={start} />)
    await waitFor(() => expect(view.getByTestId('StartFailed')).toBeTruthy())
    expect(textOf(view, 'StartFailedTitle')).toBe('Error.Title2026')
    expect(textOf(view, 'StartFailedRawText')).toBe('a module did not start')
  })
})
