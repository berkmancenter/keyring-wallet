/**
 * Link your agent — the success screen is shown once, and names this phone
 * (new-phone-new-device-plan.md §A). Continue registers the name and sets the
 * stack to the offer instead of pushing on top of it, so a return to the tab
 * does not bring "Linked ✓" back.
 */
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { AppState, Share } from 'react-native'
import QRCode from 'react-native-qrcode-svg'

import { useAgent } from '@bifold/react-hooks'

import enCopy from '../../../localization/en/en.json'
import frCopy from '../../../localization/fr/fr.json'
import ptBrCopy from '../../../localization/pt-br/pt-br.json'
import Button, { ButtonType } from '../../../components/buttons/Button'
import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens, Stacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { vtaAgent } from '../module/vtaAgent'
import { openScanner } from '../screens/openScanner'
import VtaLink, { PHONE_GRANT_POLL_EVERY_MS, PHONE_GRANT_POLL_WINDOW_MS } from '../screens/VtaLink'
import Config from 'react-native-config'
import { shareableKey } from '../screens/shareableKey'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-config', () => ({ __esModule: true, default: {} }))

type Setter = { set(next: Record<string, unknown>): void }

describe('Link your agent — done', () => {
  let navigation: { reset: jest.Mock; navigate: jest.Mock }

  beforeEach(() => {
    navigation = useNavigation() as unknown as { reset: jest.Mock; navigate: jest.Mock }
    navigation.reset.mockClear()
    navigation.navigate.mockClear()
    ;(useAgent as jest.Mock).mockReturnValue({ agent: {} })
  })

  const linked = () => {
    const controller = vtaAgent as unknown as Setter
    controller.set({
      link: {
        kind: 'linked',
        vtaDid: 'did:webvh:example:vta',
        label: 'alice',
        linkedAt: '2026-09-22T00:00:00Z',
        connection: { kind: 'online', since: 0 },
      },
    })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    return { tree, navigation }
  }

  afterEach(() => jest.restoreAllMocks())

  test('Continue names this phone on the agent, then sets the stack to the offer, with the success screen gone', async () => {
    const register = jest.spyOn(vtaAgent, 'registerThisDevice').mockResolvedValue(undefined)
    const { tree, navigation } = linked()
    // The short dated default, ready to keep or change.
    expect(tree.getByTestId(testIdWithKey('DeviceNameInput')).props.value).toMatch(/^Devices\.DefaultName/)
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkContinue')))
    })
    expect(register).toHaveBeenCalledWith({}, expect.stringMatching(/^Devices\.DefaultName/))
    // Set, not pushed: a linked phone has no operator panel under it to go back to. The
    // offer moves on to Your agent by itself when there is no other phone.
    expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: Screens.VtaNewPhoneOffer }] })
    expect(navigation.navigate).not.toHaveBeenCalledWith(Screens.VtaAgent)
  })

  test('a name the person types is the one registered, trimmed', async () => {
    const register = jest.spyOn(vtaAgent, 'registerThisDevice').mockResolvedValue(undefined)
    const { tree } = linked()
    fireEvent.changeText(tree.getByTestId(testIdWithKey('DeviceNameInput')), '  Sam’s phone ')
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkContinue')))
    })
    expect(register).toHaveBeenCalledWith({}, 'Sam’s phone')
  })

  test('a blank name falls back to the default', async () => {
    const register = jest.spyOn(vtaAgent, 'registerThisDevice').mockResolvedValue(undefined)
    const { tree } = linked()
    fireEvent.changeText(tree.getByTestId(testIdWithKey('DeviceNameInput')), '   ')
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkContinue')))
    })
    expect(register).toHaveBeenCalledWith({}, expect.stringMatching(/^Devices\.DefaultName/))
  })

  test('a refused registration does not hold the person up: the phone is linked, and it goes on', async () => {
    jest.spyOn(vtaAgent, 'registerThisDevice').mockRejectedValue(new Error('no answer'))
    const { tree, navigation } = linked()
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkContinue')))
    })
    expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: Screens.VtaNewPhoneOffer }] })
  })
})

describe('the key the admin has to add', () => {
  const showKey = (extra: Record<string, unknown>) =>
    (vtaAgent as unknown as Setter).set({
      link: {
        kind: 'showingKey',
        vtaDid: 'did:webvh:example:vta',
        label: 'alice',
        did: 'did:peer:2.temporary',
        checking: false,
        ...extra,
      },
    })

  // #30 (IN-52/53): after scanning another phone's "Add another phone" code,
  // this phone shows ITS code for that phone to scan — no admin, no Share —
  // and notices by itself when it has been added.
  describe('after scanning the other phone', () => {
    const show = () =>
      render(
        <BasicAppContext>
          <VtaLink />
        </BasicAppContext>
      )

    test('shows its code as a QR, with Copy and the code as text, and nothing about an admin', () => {
      showKey({ via: 'scan', did: 'did:key:z6MkNewPhone' })
      const tree = show()
      expect(tree.getByTestId(testIdWithKey('VtaLinkForOtherPhone'))).toHaveTextContent(/VtaLink\.AddThisPhone/)
      expect(tree.UNSAFE_getByType(QRCode).props.value).toBe('did:key:z6MkNewPhone')
      expect(tree.getByTestId(testIdWithKey('VtaLinkCopyKey'))).toBeTruthy()
      expect(tree.queryByTestId(testIdWithKey('VtaLinkGiveKeyHow'))).toBeNull()
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkShowAsText')))
      expect(tree.getByTestId(testIdWithKey('VtaLinkManualDid'))).toHaveTextContent('did:key:z6MkNewPhone')
    })

    test('checks by itself whether the other phone has added it, and says it is waiting', () => {
      jest.useFakeTimers()
      try {
        const check = jest.spyOn(vtaAgent, 'checkManualGrant').mockResolvedValue(undefined)
        showKey({ via: 'scan', did: 'did:key:z6MkNewPhone' })
        const tree = show()
        expect(tree.getByTestId(testIdWithKey('VtaLinkWaitingForPhone'))).toBeTruthy()
        // No "I've been added" to press: the check runs on its own.
        expect(tree.queryByTestId(testIdWithKey('VtaLinkCheckGrant'))).toBeNull()
        act(() => {
          jest.advanceTimersByTime(PHONE_GRANT_POLL_EVERY_MS * 2 + 10)
        })
        expect(check).toHaveBeenCalledTimes(2)
      } finally {
        jest.useRealTimers()
      }
    })

    /**
     * On a Pixel 6 (1080×2400, default text) Copy sat under the ~260 dp QR, at
     * the bottom of the scrolling card: only its top edge showed above "Stop
     * linking", and "Show as text" was off screen (2026-10-01). Larger text
     * pushes it further down. Copy now belongs to the action bar, which never
     * scrolls — this test fails if it drifts back inside the card.
     */
    test('Copy sits with Stop linking in the action bar, not under the QR', () => {
      showKey({ via: 'scan', did: 'did:key:z6MkNewPhone' })
      const tree = show()
      const card = tree.getByTestId(testIdWithKey('VtaLinkForOtherPhone'))
      const inCard = (testID: string) =>
        Boolean(card.findAll((node) => node.props?.testID === testIdWithKey(testID)).length)
      expect(tree.getByTestId(testIdWithKey('VtaLinkCopyKey'))).toBeTruthy()
      expect(inCard('VtaLinkCopyKey')).toBe(false)
      expect(inCard('VtaLinkCancel')).toBe(false)
      expect(inCard('VtaLinkKeyQr')).toBe(true)
    })

    /**
     * The code often goes to a browser on another device (an agent host's
     * Admin DID box): Copy alone left it on the phone. Share sends it — as a
     * sentence with the code on its own line, as elsewhere — over AirDrop,
     * Messages or Notes (Alberto, iPhone 11, 2026-10-01).
     */
    test('Share sits beside Copy, and sends a sentence with the code, never the bare code', () => {
      const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
      showKey({ via: 'scan', did: 'did:key:z6MkNewPhone' })
      const tree = show()
      const card = tree.getByTestId(testIdWithKey('VtaLinkForOtherPhone'))
      expect(card.findAll((node) => node.props?.testID === testIdWithKey('VtaLinkShareKey'))).toHaveLength(0)
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkShareKey')))
      const sent = share.mock.calls[0][0] as { message: string }
      expect(sent.message).toContain('did:key:z6MkNewPhone')
      expect(sent.message.startsWith('did:')).toBe(false)
    })

    /**
     * While the phone checks on its own, a check the agent did not answer
     * yet is not news: the agent may still be being made. The red "didn't
     * answer" came and went between checks and read as a failure while all
     * was well (Alberto, iPhone 11, 2026-10-01). It shows only once the
     * waiting window has run out, beside Check again.
     */
    test('no red line while it is still waiting; only once the wait runs out', () => {
      jest.useFakeTimers()
      try {
        jest.spyOn(vtaAgent, 'checkManualGrant').mockResolvedValue(undefined)
        showKey({ via: 'scan', did: 'did:key:z6MkNewPhone', noAnswer: true })
        const tree = show()
        expect(tree.getByTestId(testIdWithKey('VtaLinkWaitingForPhone'))).toBeTruthy()
        expect(tree.queryByTestId(testIdWithKey('VtaLinkNoAnswer'))).toBeNull()
        act(() => {
          jest.advanceTimersByTime(PHONE_GRANT_POLL_WINDOW_MS + PHONE_GRANT_POLL_EVERY_MS * 2)
        })
        expect(tree.getByTestId(testIdWithKey('VtaLinkNoAnswer'))).toBeTruthy()
        expect(tree.getByTestId(testIdWithKey('VtaLinkCheckAgain'))).toBeTruthy()
      } finally {
        jest.useRealTimers()
      }
    })

    // Gate efficiency item 3: a test build with E2E_CLOCKS=short waits 60 s, not 10 minutes.
    test('in a test build with E2E_CLOCKS=short, the wait runs out after 60 s', () => {
      jest.useFakeTimers()
      ;(Config as Record<string, string | undefined>).E2E_CLOCKS = 'short'
      try {
        jest.spyOn(vtaAgent, 'checkManualGrant').mockResolvedValue(undefined)
        showKey({ via: 'scan', did: 'did:key:z6MkNewPhone', noAnswer: true })
        const tree = show()
        act(() => {
          jest.advanceTimersByTime(50_000)
        })
        expect(tree.getByTestId(testIdWithKey('VtaLinkWaitingForPhone'))).toBeTruthy()
        expect(tree.queryByTestId(testIdWithKey('VtaLinkCheckAgain'))).toBeNull()
        act(() => {
          jest.advanceTimersByTime(10_000 + PHONE_GRANT_POLL_EVERY_MS * 2)
        })
        expect(tree.getByTestId(testIdWithKey('VtaLinkNoAnswer'))).toBeTruthy()
        expect(tree.getByTestId(testIdWithKey('VtaLinkCheckAgain'))).toBeTruthy()
      } finally {
        delete (Config as Record<string, string | undefined>).E2E_CLOCKS
        jest.useRealTimers()
      }
    })

    /**
     * On 228 the waiting line sat under the QR and was cut off at the bottom
     * of the scroll (a maintainer's screenshot). It is the screen's status,
     * so it sits in the bar with the buttons, always in view.
     */
    test('the waiting line sits in the action bar, not under the QR', () => {
      showKey({ via: 'scan', did: 'did:key:z6MkNewPhone' })
      const tree = show()
      const card = tree.getByTestId(testIdWithKey('VtaLinkForOtherPhone'))
      expect(tree.getByTestId(testIdWithKey('VtaLinkWaitingForPhone'))).toBeTruthy()
      expect(card.findAll((node) => node.props?.testID === testIdWithKey('VtaLinkWaitingForPhone'))).toHaveLength(0)
    })

    /**
     * The same scan lands here from an agent host's own page (a QR holding
     * just the agent's address, beside an "Admin DID" box) as from another
     * phone's "Add another phone" code: both are a bare agent DID, and the
     * phone cannot tell them apart. So the words cover both, and name no host.
     */
    test('the words cover an agent host’s Admin DID box as well as another phone', () => {
      for (const words of [enCopy, frCopy, ptBrCopy]) {
        const said = [words.VtaLink.AddThisPhone, words.VtaLink.AddThisPhoneBody, words.VtaLink.WaitingToBeAdded]
        expect(said.join(' ')).not.toMatch(/farm/i)
        expect(words.VtaLink.AddThisPhoneBody).toContain('Admin DID')
      }
      expect(enCopy.VtaLink.AddThisPhone).not.toMatch(/other phone/i)
      expect(enCopy.VtaLink.WaitingToBeAdded).not.toMatch(/other phone/i)
      expect(enCopy.VtaLink.AddThisPhoneBody).toMatch(/other phone/i)
    })
  })

  test('an agent that said nothing says so, and the button offers another go', async () => {
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    showKey({ noAnswer: true })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('VtaLinkNoAnswer'))).toHaveTextContent('VtaLink.NoAnswer')
    // A silence is not a refusal: only one of the two ever shows.
    expect(tree.queryByTestId(testIdWithKey('VtaLinkNotYet'))).toBeNull()
    // The card with the code is still there to be given to an admin; the code
    // itself now sits behind "Show the code" (#25).
    expect(tree.getByTestId(testIdWithKey('VtaLinkShowingKey'))).toBeTruthy()
    expect(tree.getByTestId(testIdWithKey('VtaLinkShareKey'))).toBeTruthy()
    expect(tree.getByText('VtaLink.TryAgain')).toBeTruthy()
  })

  /**
   * The screens above render keys, not sentences. What the person actually
   * reads lives in the string table, so the substance is checked there: the
   * agent is named, something to check is given, and nobody is told to go and
   * find an operator.
   */
  test('the words say which agent, and what to do about it', () => {
    const said = enCopy.VtaLink.NoAnswer
    expect(said).toContain('{{label}}')
    expect(said).toMatch(/exact code/i)
    expect(said).toMatch(/try again/i)
    expect(said).not.toMatch(/contact|support|administrator of/i)
  })

  /**
   * The refusal was rendered at the end of the card, after a ~350-character
   * key: on a phone it sat below the fold while the button that produced it
   * stayed pinned to the bottom of the screen, so tapping "I've been added"
   * looked like it did nothing (Android, 2026-09-22). Both messages now belong
   * to the action bar, with the button — this test fails if either drifts back
   * inside the scrolling card.
   */
  test('what the check found sits with the button, not below the key', () => {
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    showKey({ notYet: true })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    // Reveal the code, so this asserts the arrangement rather than the
    // absence of something merely collapsed.
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkShowTheCode')))
    const card = tree.getByTestId(testIdWithKey('VtaLinkShowingKey'))
    const inCard = (testID: string) =>
      Boolean(card.findAll((node) => node.props?.testID === testIdWithKey(testID)).length)
    expect(inCard('VtaLinkManualDid')).toBe(true)
    expect(inCard('VtaLinkNotYet')).toBe(false)
  })

  test('while a check is in flight neither message shows', async () => {
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    showKey({ checking: true })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(tree.queryByTestId(testIdWithKey('VtaLinkNoAnswer'))).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('VtaLinkNotYet'))).toBeNull()
  })
})

/**
 * Report #25: the link screen buried Share, Copy and "I've been added" under a
 * ~350-character code and a paragraph about a browser extension, so a tester
 * had to scroll a wall of characters to find the controls. Report #26: sharing
 * the bare code sent a `did:peer:` URI, which AirDrop handed to Finder as a URL
 * to open. Report #24: choosing "without a QR code" led to a screen offering
 * the same choice again.
 */
describe('giving the code to an admin', () => {
  const showKey = (extra: Record<string, unknown> = {}) =>
    (vtaAgent as unknown as Setter).set({
      link: {
        kind: 'showingKey',
        vtaDid: 'did:webvh:example:vta',
        label: 'alice',
        did: 'did:peer:2.Vz6Mk' + 'x'.repeat(340),
        checking: false,
        ...extra,
      },
    })

  // IN-125: one main button at a time. Before the code is handed out, Share is
  // it; once copied or shared, "I've been added" is.
  test('one main button: Share until the code is handed out, then "I\'ve been added"', async () => {
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    showKey()
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    const typeOf = (key: string) =>
      tree.UNSAFE_getAllByType(Button).find((b) => b.props.testID === testIdWithKey(key))?.props.buttonType
    expect(typeOf('VtaLinkShareKey')).toBe(ButtonType.Primary)
    expect(typeOf('VtaLinkCheckGrant')).toBe(ButtonType.Secondary)
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkCopyKey')))
    })
    expect(typeOf('VtaLinkShareKey')).toBe(ButtonType.Secondary)
    expect(typeOf('VtaLinkCheckGrant')).toBe(ButtonType.Primary)
  })

  // UX-240-a: "Securing this phone's key…" spun for minutes with no reason
  // while an approval rule held the swap.
  test('a key swap held for an approval says it waits for one, and why', () => {
    const controller = vtaAgent as unknown as Setter
    controller.set({
      link: { kind: 'linking', vtaDid: 'did:webvh:example:vta', label: 'alice', step: 'rotating' },
      awaitingConsentFor: 'https://trusttasks.org/spec/acl/swap-key/0.1',
    })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('VtaLinkState'))).toHaveTextContent('VtaLink.StepAwaitingApproval')
    expect(tree.getByTestId(testIdWithKey('VtaLinkAwaitingApproval'))).toHaveTextContent(
      'VtaLink.StepAwaitingApprovalHint'
    )
    act(() => controller.set({ awaitingConsentFor: undefined }))
    expect(tree.getByTestId(testIdWithKey('VtaLinkState'))).toHaveTextContent('VtaLink.StepRotating')
    expect(tree.queryByTestId(testIdWithKey('VtaLinkAwaitingApproval'))).toBeNull()
  })

  test('the two things to do come before the code, which starts hidden', () => {
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    showKey()
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('VtaLinkShareKey'))).toBeTruthy()
    expect(tree.getByTestId(testIdWithKey('VtaLinkCopyKey'))).toBeTruthy()
    // Where the admin adds it is in view — behind a quiet link nobody found it (219)…
    expect(tree.getByTestId(testIdWithKey('VtaLinkGiveKeyHow'))).toHaveTextContent(/VtaLink\.GiveKeyHow/)
    // IN-200: the name for whoever adds the code, the one the name field later starts with.
    expect(tree.getByTestId(testIdWithKey('VtaLinkSuggestedLabelValue'))).toHaveTextContent(
      /^Keyring — Devices\.DefaultName/
    )
    expect(tree.getByTestId(testIdWithKey('VtaLinkSuggestedLabelCopy'))).toBeTruthy()
    // …while the code itself stays out of sight until asked for.
    expect(tree.queryByTestId(testIdWithKey('VtaLinkManualDid'))).toBeNull()
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkShowTheCode')))
    expect(tree.getByTestId(testIdWithKey('VtaLinkManualDid'))).toBeTruthy()
  })

  test('what is shared is a message containing the code, not a bare URI', () => {
    const shared = shareableKey(((k: string) => k) as never, 'alice', 'did:peer:2.abc')
    expect(shared.message).not.toBe('did:peer:2.abc')
    expect(shared.message.startsWith('did:')).toBe(false)
    expect(shared.message).toContain('did:peer:2.abc')
    expect(shared.title).toBeTruthy()
  })
})

describe('the scanner these flows open', () => {
  test('is the camera with its paste-link button, never a leftover "show my QR"', () => {
    const navigate = jest.fn()
    openScanner({ navigate })
    expect(navigate).toHaveBeenCalledWith(Stacks.ConnectStack, {
      screen: Screens.Scan,
      params: { defaultToConnect: false },
    })
  })
})

describe('a link that failed', () => {
  const failed = (lastError: Record<string, unknown>) =>
    (vtaAgent as unknown as Setter).set({ link: { kind: 'notLinked', lastError } })

  test('says what was caught in words, with the original text behind Details', async () => {
    // As an iPhone's link failed on the lab (2026-09-25): the mediator socket
    // never opened, and the screen said only "something went wrong".
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    const raw = '[TrustTasks:VtiMediatorTransport] socket failed to open: network connection lost'
    failed({ reason: 'failed', detail: raw })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent('Errors.Unreachable')
    expect(tree.queryByText(raw)).toBeNull()
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkErrorDetailsToggle')))
    })
    expect(tree.getByTestId(testIdWithKey('VtaLinkErrorDetail'))).toHaveTextContent(raw)
  })

  // Alberto, 10-05: "block it" — and the admin is told to clean up the key.
  test("a community's own agent: said so, with where to remove this phone's key", () => {
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    failed({ reason: 'communityAgent' })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent('VtaLink.FailedCommunityAgent')
    expect(tree.getByTestId(testIdWithKey('VtaLinkCommunityAgentCleanup'))).toHaveTextContent(
      'VtaLink.FailedCommunityAgentCleanup'
    )
  })

  // #287's device check, Run A (10-05): an approval rule held the swap, and the
  // screen said only "That didn't work, and the app doesn't know why".
  test.each(['held', 'refused', 'noAnswer'])(
    'a swap the agent did not make (%s): says why, with the original text behind Details',
    async (swap) => {
      const mockUseAgent = useAgent as jest.Mock
      mockUseAgent.mockReturnValue({ agent: {} })
      const raw = 'auth:consent_required'
      failed({ reason: 'failed', detail: raw, swap })
      const tree = render(
        <BasicAppContext>
          <VtaLink />
        </BasicAppContext>
      )
      expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent(`VtaLink.SwapFailed.${swap}`)
      await act(async () => {
        fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkErrorDetailsToggle')))
      })
      expect(tree.getByTestId(testIdWithKey('VtaLinkErrorDetail'))).toHaveTextContent(raw)
    }
  )

  test('with nothing caught, the general sentence and no Details', () => {
    const mockUseAgent = useAgent as jest.Mock
    mockUseAgent.mockReturnValue({ agent: {} })
    failed({ reason: 'failed' })
    const tree = render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent('VtaLink.FailedOther')
    expect(tree.queryByTestId(testIdWithKey('VtaLinkErrorDetailsToggle'))).toBeNull()
  })
})

describe('Link your agent — this phone was removed', () => {
  // A removed phone can't learn over TSP that it was wiped: its next call is
  // refused "not in ACL". It never erases itself on that alone (226 rule):
  // the person chooses, and nothing is preselected.
  const erase = jest.fn()
  const controller = vtaAgent as unknown as Setter & { eraseThisPhonesCopy: jest.Mock }
  const mockUseAgent = useAgent as jest.Mock
  beforeEach(() => {
    mockUseAgent.mockReturnValue({ agent: {} })
    erase.mockReset().mockResolvedValue(undefined)
    controller.eraseThisPhonesCopy = erase
  })
  const removed = (cause?: 'wiped' | 'notInAcl') => {
    controller.set({
      link: {
        kind: 'revoked',
        vtaDid: 'did:webvh:example:vta',
        label: 'alice',
        reason: 'not in ACL',
        ...(cause ? { cause } : {}),
      },
    })
    return render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
  }

  test('says so, and offers Erase and Link again with equal weight, neither chosen', () => {
    const tree = removed('notInAcl')
    expect(tree.getByText('VtaLink.RevokedTitle')).toBeTruthy()
    expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent('VtaLink.RevokedBody')
    const eraseButton = tree.getByTestId(testIdWithKey('VtaLinkErase'))
    const again = tree.getByTestId(testIdWithKey('VtaLinkScanAgain'))
    expect(JSON.stringify(eraseButton.props.style)).toBe(JSON.stringify(again.props.style))
    expect(erase).not.toHaveBeenCalled()
  })

  test('a positive wipe signal changes the words, not the choice: nothing is erased by itself', () => {
    const tree = removed('wiped')
    expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent('VtaLink.RevokedBodyWiped')
    expect(tree.getByTestId(testIdWithKey('VtaLinkErase'))).toBeTruthy()
    expect(erase).not.toHaveBeenCalled()
  })

  test('Erase says what goes and what stays, and erases only once confirmed', async () => {
    const tree = removed('notInAcl')
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkErase')))
    expect(tree.getByTestId(testIdWithKey('VtaLinkEraseWhat'))).toHaveTextContent('VtaLink.RevokedEraseWhat')
    expect(erase).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkEraseConfirm')))
    })
    expect(erase).toHaveBeenCalledWith({})
  })

  test('once erased, the phone is unlinked and says its copy is gone', async () => {
    erase.mockImplementation(async () => controller.set({ link: { kind: 'notLinked' } }))
    const tree = removed('notInAcl')
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkErase')))
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkEraseConfirm')))
    })
    expect(tree.getByTestId(testIdWithKey('VtaLinkErased'))).toHaveTextContent('VtaLink.RevokedErased')
  })

  // pnmlink's link-again-rescan, the press: Link again forgets the removed agent's link and opens the scanner, so the
  // same agent scanned again starts a new link (vtaAgentLink covers what relink leaves behind).
  test('Link again forgets the removed link and opens the scanner', () => {
    const relink = jest.spyOn(vtaAgent, 'relink').mockImplementation(() => undefined)
    const navigation = useNavigation() as unknown as { navigate: jest.Mock }
    navigation.navigate.mockClear()
    const tree = removed('notInAcl')
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkScanAgain')))
    expect(relink).toHaveBeenCalledTimes(1)
    expect(navigation.navigate).toHaveBeenCalledWith(Stacks.ConnectStack, {
      screen: Screens.Scan,
      params: { defaultToConnect: false },
    })
    relink.mockRestore()
  })

  test('Keep backs out of erasing, and nothing is sent', () => {
    const tree = removed('notInAcl')
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkErase')))
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkEraseKeep')))
    expect(tree.queryByTestId(testIdWithKey('VtaLinkEraseWhat'))).toBeNull()
    expect(erase).not.toHaveBeenCalled()
  })
})

/**
 * An agent host's automatic connection (vtafarm-api mobile connection): the
 * person sees which agent and which site before anything is sent, then that
 * the host is setting the agent up — never a code to compare, which this
 * flow does not have — and, if it stops, why in the host's terms.
 */
describe("an agent host's automatic connection", () => {
  const VTA = 'did:webvh:QmXo:dids.ic3.dev:alice-vta'
  const at = (kind: string, extra: Record<string, unknown> = {}) =>
    (vtaAgent as unknown as Setter).set({
      link: {
        kind,
        via: 'host',
        vtaDid: VTA,
        label: 'dids.ic3.dev',
        offerUrl: 'vtafarm-api.ic3.dev',
        exp: 2e12,
        ...extra,
      },
    })
  const show = () =>
    render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
  beforeEach(() => (useAgent as jest.Mock).mockReturnValue({ agent: {} }))

  test('asks first, showing the agent’s full address and the site the code came from', () => {
    at('confirming')
    const tree = show()
    const card = tree.getByTestId(testIdWithKey('VtaLinkConfirm'))
    expect(card).toHaveTextContent(/VtaLink\.Host\.ConfirmTitle/)
    expect(card).toHaveTextContent(/VtaLink\.Host\.ConfirmBody/)
    expect(tree.getByTestId(testIdWithKey('VtaLinkHostSite'))).toHaveTextContent(/VtaLink\.Host\.CodeFrom/)
    expect(tree.getByTestId(testIdWithKey('VtaLinkAgentAddress'))).toHaveTextContent(VTA)
    expect(tree.getByTestId(testIdWithKey('VtaLinkButton'))).toHaveTextContent('VtaLink.Host.Connect')
    expect(tree.getByTestId(testIdWithKey('VtaLinkCancel'))).toHaveTextContent('VtaLink.Host.NotNow')
  })

  test('Connect confirms, and Not now cancels', () => {
    at('confirming')
    const confirm = jest.spyOn(vtaAgent, 'confirmOffer').mockResolvedValue(undefined)
    const cancel = jest.spyOn(vtaAgent, 'cancelLink').mockImplementation(() => undefined)
    const tree = show()
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkButton')))
    expect(confirm).toHaveBeenCalled()
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkCancel')))
    expect(cancel).toHaveBeenCalled()
  })

  test('while the host sets the agent up: says so, with no code to compare', () => {
    at('awaitingGrant', { code: '' })
    const tree = show()
    expect(tree.getByTestId(testIdWithKey('VtaLinkHostSettingUp'))).toHaveTextContent(/VtaLink\.Host\.SettingUpTitle/)
    expect(tree.queryByTestId(testIdWithKey('VtaLinkCode'))).toBeNull()
    expect(tree.getByTestId(testIdWithKey('VtaLinkCancel'))).toBeTruthy()
  })

  test('names the step the setup is at, and how long the whole setup has taken', () => {
    at('awaitingGrant', {
      code: '',
      stage: { step: 'signingIn', attempt: 3, of: 24, since: Date.now() - 5_000, startedAt: Date.now() - 65_000 },
    })
    const tree = show()
    expect(tree.getByTestId(testIdWithKey('VtaLinkHostStep_creating'))).toHaveTextContent(
      /VtaLink\.Host\.Steps\.Creating/
    )
    // The current step carries the screen's state line, which the runners read.
    expect(tree.getByTestId(testIdWithKey('VtaLinkState'))).toHaveTextContent(/VtaLink\.Host\.Steps\.SigningIn/)
    expect(tree.getByTestId(testIdWithKey('VtaLinkHostStepElapsed'))).toHaveTextContent(/^1:0[56]$/)
    expect(tree.getByTestId(testIdWithKey('VtaLinkHostSettingUp'))).not.toHaveTextContent(/SettingUpWaiting/)
  })

  test.each([
    'badKey',
    'badRequest',
    'badAnswer',
    'expired',
    'taken',
    'unavailable',
    'busy',
    'unreachable',
    'notAccepted',
    'gone',
    'timedOut',
    'setupFailed',
    'needsScreenLock',
  ])('stopped (%s): says why in the host’s terms, every locale having the words', (hostReason) => {
    const controller = vtaAgent as unknown as Setter
    controller.set({ link: { kind: 'notLinked', lastError: { reason: 'failed', hostReason } } })
    const tree = show()
    expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent(`VtaLink.Host.Failed.${hostReason}`)
    for (const words of [enCopy, frCopy, ptBrCopy]) {
      const failed = (words.VtaLink as unknown as { Host: { Failed: Record<string, string> } }).Host.Failed
      expect(failed[hostReason]).toEqual(expect.any(String))
    }
  })

  test('the words name no provider, and the Admin DID way stays the fallback', () => {
    for (const words of [enCopy, frCopy, ptBrCopy]) {
      const host = JSON.stringify((words.VtaLink as unknown as { Host: unknown }).Host)
      expect(host).not.toMatch(/farm/i)
      expect(host).toContain('Admin DID')
    }
  })
})

// 239, iPhone: "Add" on the agent chips, then back, and "Your agent" read
// "Link your agent" until the app was restarted. Leaving this screen while an
// agent is being added, before it is linked, gives the adding up, as Cancel does.
describe('leaving while adding another agent', () => {
  const nav = useNavigation() as unknown as { addListener?: jest.Mock }
  let leave: (() => void) | undefined
  beforeEach(() => {
    leave = undefined
    nav.addListener = jest.fn((event: string, handler: () => void) => {
      if (event === 'beforeRemove') leave = handler
      return jest.fn()
    })
  })
  afterEach(() => {
    delete nav.addListener
    ;(vtaAgent as unknown as Setter).set({ addingAgent: false, link: { kind: 'notLinked' } })
    jest.restoreAllMocks()
  })

  const leaveWith = (state: Record<string, unknown>) => {
    ;(vtaAgent as unknown as Setter).set(state)
    // An earlier test in this file spies on it too: count from here.
    const cancel = jest.spyOn(vtaAgent, 'cancelLink').mockImplementation(() => undefined)
    cancel.mockClear()
    render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
    expect(leave).toBeDefined()
    act(() => leave?.())
    return cancel
  }

  test('before the new agent is linked: back to the agent before', () => {
    expect(leaveWith({ addingAgent: true, link: { kind: 'notLinked' } })).toHaveBeenCalledTimes(1)
  })

  test('once the new agent is linked, or when not adding one: nothing to give up', () => {
    expect(
      leaveWith({
        addingAgent: true,
        link: {
          kind: 'linked',
          vtaDid: 'did:webvh:new',
          label: 'new',
          linkedAt: 't',
          connection: { kind: 'online', since: 0 },
        },
      })
    ).not.toHaveBeenCalled()
    jest.restoreAllMocks()
    expect(leaveWith({ addingAgent: false, link: { kind: 'notLinked' } })).not.toHaveBeenCalled()
  })
})

// IN-135: a link left part-way picks back up with the same key; a failure
// that was not a refusal offers to try again with it.
describe('picking a link back up', () => {
  const render_ = () =>
    render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
  beforeEach(() => (useAgent as jest.Mock).mockReturnValue({ agent: {} }))
  afterEach(() => {
    ;(vtaAgent as unknown as Setter).set({ link: { kind: 'notLinked' } })
    jest.restoreAllMocks()
  })

  test('a key shown again says the agent may already have added this phone', () => {
    ;(vtaAgent as unknown as Setter).set({
      link: {
        kind: 'showingKey',
        vtaDid: 'did:webvh:example:vta',
        label: 'alice',
        did: 'did:key:z6Mk',
        checking: false,
        resumed: true,
      },
    })
    expect(render_().getByTestId(testIdWithKey('VtaLinkResumed'))).toHaveTextContent('VtaLink.ResumedHint')
  })

  test('a failure that was not a refusal, with the key still held: Try again uses it', async () => {
    jest.spyOn(vtaAgent, 'pendingLinkKey').mockResolvedValue({ vtaDid: 'did:webvh:example:vta', did: 'did:key:z6Mk' })
    const resume = jest.spyOn(vtaAgent, 'resumeLink').mockResolvedValue(true)
    ;(vtaAgent as unknown as Setter).set({
      link: { kind: 'notLinked', lastError: { reason: 'failed', vtaDid: 'did:webvh:example:vta', label: 'alice' } },
    })
    const tree = render_()
    await act(async () => undefined)
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkTryAgain')))
    expect(resume).toHaveBeenCalledWith(expect.anything(), 'did:webvh:example:vta')
  })

  // linkfail's swap-held-try-again / swap-refused-no-try-again (gate efficiency item 12).
  test.each([
    ['held for an approval', 'held', true],
    ['refused', 'refused', false],
  ])('a key swap the agent %s: Try again shown %s', async (_what, swap, shown) => {
    jest.spyOn(vtaAgent, 'pendingLinkKey').mockResolvedValue({ vtaDid: 'did:webvh:example:vta', did: 'did:key:z6Mk' })
    ;(vtaAgent as unknown as Setter).set({
      link: {
        kind: 'notLinked',
        lastError: { reason: 'failed', swap, vtaDid: 'did:webvh:example:vta', label: 'alice' },
      },
    })
    const tree = render_()
    await act(async () => undefined)
    expect(Boolean(tree.queryByTestId(testIdWithKey('VtaLinkTryAgain')))).toBe(shown)
  })

  // linkfail's swap-held-try-again, the press itself: Try again on a held swap checks the same key with its agent.
  test('a key swap held for an approval: Try again checks the same key with its agent', async () => {
    jest.spyOn(vtaAgent, 'pendingLinkKey').mockResolvedValue({ vtaDid: 'did:webvh:example:vta', did: 'did:key:z6Mk' })
    const resume = jest.spyOn(vtaAgent, 'resumeLink').mockResolvedValue(true)
    ;(vtaAgent as unknown as Setter).set({
      link: {
        kind: 'notLinked',
        lastError: { reason: 'failed', swap: 'held', vtaDid: 'did:webvh:example:vta', label: 'alice' },
      },
    })
    const tree = render_()
    await act(async () => undefined)
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkTryAgain')))
    expect(resume).toHaveBeenCalledWith(expect.anything(), 'did:webvh:example:vta')
  })

  // linkfail's swap-held-no-retry and the refused row's no-retry half: away and back, the screen keeps its words and
  // asks the agent nothing by itself. Each try would wait on the approver again; the person chooses Try again.
  test.each([
    ['held for an approval', 'held'],
    ['refused', 'refused'],
  ])('a key swap %s: back in the foreground, the words stay and nothing is asked', async (_what, swap) => {
    jest.useFakeTimers()
    try {
      jest.spyOn(vtaAgent, 'pendingLinkKey').mockResolvedValue({ vtaDid: 'did:webvh:example:vta', did: 'did:key:z6Mk' })
      const resume = jest.spyOn(vtaAgent, 'resumeLink').mockResolvedValue(true)
      const check = jest.spyOn(vtaAgent, 'checkManualGrant').mockResolvedValue(undefined)
      const changes: ((next: string) => void)[] = []
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, handler: (next: string) => void) => {
        changes.push(handler)
        return { remove: () => undefined }
      }) as never)
      ;(vtaAgent as unknown as Setter).set({
        link: {
          kind: 'notLinked',
          lastError: { reason: 'failed', swap, vtaDid: 'did:webvh:example:vta', label: 'alice' },
        },
      })
      const tree = render_()
      await act(async () => undefined)
      // The screen really listens: with no handler caught, the rows below would pass having delivered nothing.
      expect(changes.length).toBeGreaterThan(0)
      await act(async () => changes.forEach((c) => c('background')))
      await act(async () => changes.forEach((c) => c('active')))
      await act(async () => {
        jest.advanceTimersByTime(30_000)
      })
      expect(tree.getByTestId(testIdWithKey('VtaLinkError'))).toHaveTextContent(`VtaLink.SwapFailed.${swap}`)
      expect(tree.queryByTestId(testIdWithKey('VtaLinkCheckGrant'))).toBeNull()
      expect(tree.queryByTestId(testIdWithKey('VtaLinkWaitingForPhone'))).toBeNull()
      expect(resume).not.toHaveBeenCalled()
      expect(check).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  test('a dead host code, or a refusal, offers no Try again: it says to make a new code', async () => {
    const pending = jest
      .spyOn(vtaAgent, 'pendingLinkKey')
      .mockResolvedValue({ vtaDid: 'did:webvh:example:vta', did: 'did:key:z6Mk' })
    for (const lastError of [
      { reason: 'expired', hostReason: 'expired', vtaDid: 'did:webvh:example:vta', label: 'alice' },
      { reason: 'communityAgent', vtaDid: 'did:webvh:example:vta', label: 'alice' },
    ]) {
      ;(vtaAgent as unknown as Setter).set({ link: { kind: 'notLinked', lastError } })
      const tree = render_()
      await act(async () => undefined)
      expect(tree.queryByTestId(testIdWithKey('VtaLinkTryAgain'))).toBeNull()
      tree.unmount()
    }
    expect(pending).not.toHaveBeenCalled()
  })
})

// WJR2-5FZ8: while another VTA is added the link screen said only "link your VTA": no word of the VTA left, no way back.
describe('Link your VTA, while another VTA is being added', () => {
  const controller = vtaAgent as unknown as Setter
  const ALICE = { vtaDid: 'did:webvh:example:alice', label: 'alice' }
  const BOB = { vtaDid: 'did:webvh:example:bob', label: 'bob' }
  let navigation: { goBack: jest.Mock }
  beforeEach(() => {
    navigation = useNavigation() as unknown as { goBack: jest.Mock }
    navigation.goBack.mockClear()
    ;(useAgent as jest.Mock).mockReturnValue({ agent: {} })
  })
  afterEach(() => {
    controller.set({ addingAgent: false, agents: undefined, link: { kind: 'notLinked' } })
    jest.restoreAllMocks()
  })
  const draw = (state: Record<string, unknown>) => {
    controller.set({ link: { kind: 'notLinked' }, ...state })
    return render(
      <BasicAppContext>
        <VtaLink />
      </BasicAppContext>
    )
  }

  test('says an add is under way, and "Back to <name>" goes back to the VTA before (the cancel)', () => {
    const cancel = jest.spyOn(vtaAgent, 'cancelLink').mockImplementation(() => undefined)
    const tree = draw({ addingAgent: true, agents: [ALICE] })
    expect(tree.getByTestId(testIdWithKey('VtaLinkAdding'))).toBeTruthy()
    expect(tree.getByText('VtaLink.AddingBody')).toBeTruthy()
    const back = tree.getByTestId(testIdWithKey('VtaLinkBackToVta'))
    expect(back.props.accessibilityLabel).toBe('VtaLink.BackToVta')
    fireEvent.press(back)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(navigation.goBack).toHaveBeenCalledTimes(1)
  })

  test('with more than one VTA on the phone, none is guessed: "Back to My VTA"', () => {
    const tree = draw({ addingAgent: true, agents: [ALICE, BOB] })
    expect(tree.getByTestId(testIdWithKey('VtaLinkBackToVta')).props.accessibilityLabel).toBe('VtaLink.BackToMyVta')
  })

  // #1446's review: once an offer is scanned the link moves on through its steps; the note stays through each (eb).
  const NEW = { vtaDid: 'did:webvh:example:new', label: 'new' }
  const FAR = 9_999_999_999
  test.each([
    ['confirming', { kind: 'confirming', offerUrl: 'https://link.example/o', exp: FAR, ...NEW }],
    [
      'awaiting the grant',
      { kind: 'awaitingGrant', offerUrl: 'https://link.example/o', exp: FAR, code: '482913', ...NEW },
    ],
  ])('%s: the note, and Back still runs the cancel', (_step, link) => {
    const cancel = jest.spyOn(vtaAgent, 'cancelLink').mockImplementation(() => undefined)
    const tree = draw({ addingAgent: true, agents: [ALICE], link })
    expect(tree.getByTestId(testIdWithKey('VtaLinkAdding'))).toBeTruthy()
    fireEvent.press(tree.getByTestId(testIdWithKey('VtaLinkBackToVta')))
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  test('linking: the note, but no Back (that step writes the link, and has no Cancel of its own)', () => {
    const tree = draw({ addingAgent: true, agents: [ALICE], link: { kind: 'linking', step: 'connecting', ...NEW } })
    expect(tree.getByTestId(testIdWithKey('VtaLinkAdding'))).toBeTruthy()
    expect(tree.queryByTestId(testIdWithKey('VtaLinkBackToVta'))).toBeNull()
  })

  test('CONTROL: a first link (no add under way): no such line', () => {
    const tree = draw({ addingAgent: false, agents: undefined })
    expect(tree.queryByTestId(testIdWithKey('VtaLinkAdding'))).toBeNull()
  })
})
