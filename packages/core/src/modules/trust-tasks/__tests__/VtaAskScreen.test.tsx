/**
 * The "Which VTA?" screen: what it shows, that No sends nothing, that Yes sends once, and the words for each
 * ending, against fake steps.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import type { VtaAskPreview, VtaAskSendResult } from '../module/vtaAsk'
import { VtaAskFlow, type VtaAskSteps } from '../screens/VtaAsk'
import { VtaAskIds } from '../screens/VtaAsk.ids'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const LINK = 'https://link.trustoverip.org/t#_from=did:peer:2.x&_id=XOcGXOQTCHb5iz4T2JD2RQ'
const PREVIEW: VtaAskPreview = { label: 'Test HCP site', didShort: 'did:peer:2.Ez6LSqnPsQ1h…', exp: 1_800_000_600 }

const steps = (over: Partial<VtaAskSteps> = {}): jest.Mocked<VtaAskSteps> =>
  ({
    preview: jest.fn(() => ({ kind: 'ready', preview: PREVIEW })),
    answer: jest.fn(async () => ({ kind: 'sent' })),
    decline: jest.fn(async () => ({ kind: 'declined' })),
    ...over,
  }) as jest.Mocked<VtaAskSteps>

const onClose = jest.fn()
const show = async (
  s: VtaAskSteps,
  link: string | null = LINK,
  onConnect?: (hcpLink: string, from: { site?: true; label?: string }) => void
) => {
  const tree = render(
    <BasicAppContext>
      <VtaAskFlow link={link ?? undefined} steps={s} onClose={onClose} onConnect={onConnect} />
    </BasicAppContext>
  )
  await act(async () => undefined)
  return tree
}
const press = async (tree: ReturnType<typeof render>, key: string) =>
  act(async () => {
    fireEvent.press(tree.getByTestId(id(key)))
  })

beforeEach(() => onClose.mockReset())

describe('the question', () => {
  const openDetails = (tree: ReturnType<typeof render>) =>
    fireEvent.press(tree.getByTestId(id(VtaAskIds.detailsToggle)))

  it('asks in one line, says what the site gets, then Continue and No thanks; the rest waits behind Details, closed', async () => {
    const tree = await show(steps())
    expect(tree.getByTestId(id(VtaAskIds.confirm))).toBeTruthy()
    expect(tree.getByTestId(id(VtaAskIds.title)).props.children).toBe('VtaAsk.SendRequestTitle')
    // One line on what the site gets, then Continue (the Yes) and No thanks.
    expect(tree.getByTestId(id(VtaAskIds.onlyAddress)).props.children).toBe('VtaAsk.OnlyAddressLine')
    expect(tree.getByTestId(id(VtaAskIds.yes)).props.accessibilityLabel).toBe('Global.Continue')
    expect(tree.getByTestId(id(VtaAskIds.no)).props.accessibilityLabel).toBe('VtaAsk.NoThanks')
    const toggle = tree.getByTestId(id(VtaAskIds.detailsToggle))
    expect(toggle.props.accessibilityRole).toBe('button')
    expect(toggle.props.accessibilityState).toEqual({ expanded: false })
    for (const row of [VtaAskIds.details, VtaAskIds.unverified, VtaAskIds.contact, VtaAskIds.sends, VtaAskIds.expires])
      expect(tree.queryByTestId(id(row))).toBeNull()
    // Gone from the screen: the long body, the name row and the "then" row.
    for (const words of ['VtaAsk.ConfirmBody', 'VtaAsk.Name', 'VtaAsk.NoName', 'VtaAsk.ThenConnect'])
      expect(tree.queryByText(words)).toBeNull()
  })

  it('Details holds that the name is not checked, the address, what is sent, and the expiry', async () => {
    const tree = await show(steps())
    await act(async () => openDetails(tree))
    expect(tree.getByTestId(id(VtaAskIds.detailsToggle)).props.accessibilityState).toEqual({ expanded: true })
    expect(tree.getByTestId(id(VtaAskIds.details))).toBeTruthy()
    expect(tree.getByText('VtaAsk.NameChecked')).toBeTruthy()
    expect(tree.getByTestId(id(VtaAskIds.unverified)).props.children).toBe('VtaAsk.Unverified')
    expect(tree.getByTestId(id(VtaAskIds.contact)).props.children).toBe(PREVIEW.didShort)
    expect(tree.getByTestId(id(VtaAskIds.expires))).toBeTruthy()
    // What is sent, said before Yes: the VTA's address only.
    expect(tree.getByTestId(id(VtaAskIds.sends)).props.children).toBe('VtaAsk.OnlyTheAddress')
    // And closes again.
    await act(async () => openDetails(tree))
    expect(tree.queryByTestId(id(VtaAskIds.details))).toBeNull()
  })

  it('with no name given: the title has none, and Details has no "not checked" row', async () => {
    const tree = await show(
      steps({ preview: jest.fn(() => ({ kind: 'ready', preview: { ...PREVIEW, label: undefined } })) })
    )
    expect(tree.getByTestId(id(VtaAskIds.title)).props.children).toBe('VtaAsk.SendRequestTitleNoName')
    await act(async () => openDetails(tree))
    expect(tree.queryByTestId(id(VtaAskIds.unverified))).toBeNull()
    expect(tree.getByTestId(id(VtaAskIds.contact))).toBeTruthy()
  })

  it('shows the reader words for a code it cannot use, and nothing to answer', async () => {
    const tree = await show(steps({ preview: jest.fn(() => ({ kind: 'say', ui: 'expired' })) }))
    expect(tree.getByText('Scan.TriggerLinkExpired')).toBeTruthy()
    expect(tree.queryByTestId(id(VtaAskIds.yes))).toBeNull()
  })

  it('treats a missing link as a code it cannot use', async () => {
    const s = steps()
    const tree = await show(s, null)
    expect(tree.getByText('Scan.TriggerLinkInvalid')).toBeTruthy()
    expect(s.preview).not.toHaveBeenCalled()
  })
})

describe('the answer', () => {
  it('No tells the site no once, sends no address, and closes the screen', async () => {
    const s = steps()
    const tree = await show(s)
    const no = tree.getByTestId(id(VtaAskIds.no))
    await act(async () => {
      fireEvent.press(no)
      fireEvent.press(no)
    })
    expect(s.decline).toHaveBeenCalledTimes(1)
    expect(s.decline).toHaveBeenCalledWith(LINK)
    expect(s.answer).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('No still closes the screen when the no cannot be sent', async () => {
    const tree = await show(steps({ decline: jest.fn(async () => Promise.reject(new Error('no route'))) }))
    await press(tree, VtaAskIds.no)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Yes sends once, even when pressed twice', async () => {
    let finish: (r: VtaAskSendResult) => void = () => undefined
    const s = steps({ answer: jest.fn(() => new Promise<VtaAskSendResult>((resolve) => (finish = resolve))) })
    const tree = await show(s)
    const yes = tree.getByTestId(id(VtaAskIds.yes))
    await act(async () => {
      fireEvent.press(yes)
      fireEvent.press(yes)
    })
    expect(s.answer).toHaveBeenCalledTimes(1)
    expect(s.answer).toHaveBeenCalledWith(LINK)
    expect(tree.getByTestId(id(VtaAskIds.sending))).toBeTruthy()
    await act(async () => finish({ kind: 'sent' }))
    expect(tree.getByText('VtaAsk.Sent')).toBeTruthy()
  })

  it.each([
    ['sent', 'VtaAsk.Sent'],
    ['expired', 'VtaAsk.Expired'],
    ['no-vta', 'VtaAsk.NoVta'],
    ['invalid', 'Scan.TriggerLinkInvalid'],
    ['used', 'VtaAsk.Used'],
    ['failed', 'VtaAsk.Failed'],
  ] as const)('says how it ended: %s', async (kind, words) => {
    const tree = await show(steps({ answer: jest.fn(async () => ({ kind })) }))
    await press(tree, VtaAskIds.yes)
    expect(tree.getByText(words)).toBeTruthy()
    await press(tree, VtaAskIds.done)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('says it was not sent when the step throws', async () => {
    const tree = await show(steps({ answer: jest.fn(async () => Promise.reject(new Error('boom'))) }))
    await press(tree, VtaAskIds.yes)
    expect(tree.getByText('VtaAsk.Failed')).toBeTruthy()
  })
})

describe('one scan: a code that also names an agent', () => {
  const HCP_LINK = 'https://link.trustoverip.org/t#_from=did:key:z6Mk…&_id=3f2b…&_type=/vti/flow/hcp-connect/0.1'
  const connecting = (over: Partial<VtaAskSteps> = {}) =>
    steps({ preview: jest.fn(() => ({ kind: 'ready', preview: { ...PREVIEW, connectsAgent: true } })), ...over })

  it('goes on to "Connect an agent" with the agent\'s link once the address is sent', async () => {
    const onConnect = jest.fn()
    const tree = await show(
      connecting({ answer: jest.fn(async (): Promise<VtaAskSendResult> => ({ kind: 'sent', hcpLink: HCP_LINK })) }),
      LINK,
      onConnect
    )
    await press(tree, VtaAskIds.yes)
    expect(onConnect).toHaveBeenCalledTimes(1)
    // The answer said nothing of the site: no `site`, no name.
    expect(onConnect).toHaveBeenCalledWith(HCP_LINK, {})
    // "Connect an agent" may open in another tab: this screen, left where it was, says it was sent, never "Sending…".
    expect(tree.queryByTestId(id(VtaAskIds.sending))).toBeNull()
    expect(tree.getByText('VtaAsk.Sent')).toBeTruthy()
  })

  it('passes on the name and _c=site, when the answer has them', async () => {
    const onConnect = jest.fn()
    const answer = jest.fn(
      async (): Promise<VtaAskSendResult> => ({ kind: 'sent', hcpLink: HCP_LINK, site: true, label: 'Test HCP site' })
    )
    const tree = await show(connecting({ answer }), LINK, onConnect)
    await press(tree, VtaAskIds.yes)
    expect(onConnect).toHaveBeenCalledWith(HCP_LINK, { site: true, label: 'Test HCP site' })
  })

  it('with HCP off (no "Connect an agent"), just says it was sent', async () => {
    const tree = await show(
      connecting({ answer: jest.fn(async (): Promise<VtaAskSendResult> => ({ kind: 'sent', hcpLink: HCP_LINK })) })
    )
    await press(tree, VtaAskIds.yes)
    expect(tree.getByText('VtaAsk.Sent')).toBeTruthy()
  })

  it('does not go on when the send did not go through', async () => {
    const onConnect = jest.fn()
    const tree = await show(
      connecting({ answer: jest.fn(async (): Promise<VtaAskSendResult> => ({ kind: 'failed' })) }),
      LINK,
      onConnect
    )
    await press(tree, VtaAskIds.yes)
    expect(onConnect).not.toHaveBeenCalled()
    expect(tree.getByText('VtaAsk.Failed')).toBeTruthy()
  })
})
