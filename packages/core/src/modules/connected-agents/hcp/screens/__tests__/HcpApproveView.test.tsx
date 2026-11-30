/**
 * Agent connect, the HCP approve flow as views (backlog Section C, U1; canvas frame 50): HcpApproveView with its face
 * or fingerprint check, HcpConnectFlowView's one view per state, the HCP copy's language, and the catalogue's HCP word
 * source. Views only: nothing here runs the flow.
 */
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import path from 'path'
import React from 'react'
import type * as reactI18next from 'react-i18next'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { buildHcpWordSource, HCP_WORD_SOURCE } from '../../../__tests__/fixtures/hcpWordSource'
import { HCP_APPROVAL_VIEW } from '../../../__tests__/fixtures/screenStatesHcpApprove'
import type { HcpApproveState } from '../../approveFlow'
import { HCP_COPY, hcpText } from '../../copy'
import { HCP_EFFECT_KINDS, type HcpApprovalView } from '../../types'
import HcpApproveView, { HCP_ROW_ICONS, HCP_UNKNOWN_ROW_ICON, HcpApproveViewProps } from '../HcpApproveView'
import HcpConnectFlowView, { HcpConnectFlowViewProps } from '../HcpConnectFlowView'
import { hcpLanguageOf, useHcpCopy } from '../useHcpCopy'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)

/** Every string drawn under `node`, in order (a rendered JSON tree, or a test instance). */
const textsOf = (node: unknown, out: string[] = []): string[] => {
  if (node == null) return out
  if (typeof node === 'string') {
    // An icon draws as one private-use glyph: not text.
    if (!/^\p{Co}+$/u.test(node)) out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    node.forEach((child) => textsOf(child, out))
    return out
  }
  const children = (node as { children?: unknown }).children
  if (children) textsOf(children, out)
  return out
}

describe('HcpApproveView', () => {
  const approve = (over: Partial<HcpApproveViewProps> = {}) => {
    const props: HcpApproveViewProps = {
      name: 'Notes helper',
      view: HCP_APPROVAL_VIEW,
      confirm: jest.fn(async () => true),
      onApprove: jest.fn(),
      ...over,
    }
    return { props, tree: show(<HcpApproveView {...props} />) }
  }
  const press = (tree: ReturnType<typeof show>) => fireEvent.press(tree.getByTestId(id('HcpApproveButton')))
  const disabled = (tree: ReturnType<typeof show>) =>
    tree.getByTestId(id('HcpApproveButton')).props.accessibilityState.disabled

  it('draws the title, the rows verbatim and in order, Keyring\'s "not signing in" line, the warning box, then Approve', () => {
    const { tree } = approve()
    expect(tree.getAllByTestId(id('HcpApproveRow'))).toHaveLength(6)
    expect(textsOf(tree.toJSON())).toEqual([
      en('ApproveTitle', { name: 'Notes helper' }),
      ...HCP_APPROVAL_VIEW.rows,
      en('ApproveNotSignIn'),
      en('ApproveOwnTerminal'),
      en('Approve'),
    ])
    expect(tree.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(en('ApproveOwnTerminal'))
    expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityLabel).toBe(en('Approve'))
  })

  it('draws one row per summary it is given, each in its own row', () => {
    const view: HcpApprovalView = { ...HCP_APPROVAL_VIEW, rows: ['First.', 'Second.'], rowKinds: ['hcpClient', null] }
    const { tree } = approve({ view })
    const rows = tree.getAllByTestId(id('HcpApproveRow'))
    expect(rows.map((row) => textsOf(row))).toEqual([['First.'], ['Second.']])
  })

  it('draws a row as plain text, never interpreted', () => {
    const view = { ...HCP_APPROVAL_VIEW, rows: ['<b>Run by</b> {{name}} & co.', ...HCP_APPROVAL_VIEW.rows.slice(1)] }
    const { tree } = approve({ view })
    expect(tree.getByText('<b>Run by</b> {{name}} & co.')).toBeTruthy()
  })

  it('approves only after the face or fingerprint check passes', async () => {
    const { props, tree } = approve()
    press(tree)
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
    expect(props.confirm).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the check is declined', async () => false],
    ['the check fails with an error', async () => Promise.reject(new Error('no biometrics'))],
    ['the check answers something other than true', async () => 'confirmed' as unknown as boolean],
    ['the check answers a truthy number', async () => 1 as unknown as boolean],
  ])('never approves when %s', async (_, confirm) => {
    const { props, tree } = approve({ confirm: jest.fn(confirm) })
    press(tree)
    await waitFor(() => expect(props.confirm).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(props.onApprove).not.toHaveBeenCalled()
    // And the person can try the check again.
    expect(disabled(tree)).toBe(false)
  })

  it('approves once: after a passed check, Approve is spent', async () => {
    const { props, tree } = approve()
    press(tree)
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
    expect(disabled(tree)).toBe(true)
    press(tree)
    await act(async () => undefined)
    expect(props.confirm).toHaveBeenCalledTimes(1)
    expect(props.onApprove).toHaveBeenCalledTimes(1)
  })

  it('asks once while a check is open', async () => {
    let answer: (value: boolean) => void = () => undefined
    const confirm = jest.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
    const { props, tree } = approve({ confirm })
    press(tree)
    press(tree)
    expect(confirm).toHaveBeenCalledTimes(1)
    await act(async () => answer(true))
    expect(props.onApprove).toHaveBeenCalledTimes(1)
  })

  it('busy: Approve is disabled and asks nothing', async () => {
    const { props, tree } = approve({ busy: true })
    expect(disabled(tree)).toBe(true)
    press(tree)
    await act(async () => undefined)
    expect(props.confirm).not.toHaveBeenCalled()
    expect(props.onApprove).not.toHaveBeenCalled()
  })

  // control: the same press with a check that passes does approve, so the "never" cases above are not vacuous.
  it('control: a passing check after a declined one approves', async () => {
    const confirm = jest.fn<Promise<boolean>, []>().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const { props, tree } = approve({ confirm })
    press(tree)
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(props.onApprove).not.toHaveBeenCalled()
    press(tree)
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
  })

  describe("each row's icon is its effect kind's, never its position's", () => {
    /** The icon drawn in each row, in order. */
    const rowIcons = (tree: ReturnType<typeof show>) =>
      tree.getAllByTestId(id('HcpApproveRow')).map((row) => row.findByType(Icon).props.name as string)
    const withRows = (rowKinds: HcpApprovalView['rowKinds']): HcpApprovalView => ({
      ...HCP_APPROVAL_VIEW,
      rows: rowKinds.map((kind, i) => `Row ${i} (${kind ?? 'unknown'}).`),
      rowKinds,
    })

    it('has one icon for every §5.1 kind, and none for a kind that is not one', () => {
      expect(Object.keys(HCP_ROW_ICONS).sort()).toEqual([...HCP_EFFECT_KINDS].sort())
      const icons = HCP_EFFECT_KINDS.map((kind) => HCP_ROW_ICONS[kind])
      expect(new Set(icons).size).toBe(HCP_EFFECT_KINDS.length)
      expect(icons).not.toContain(HCP_UNKNOWN_ROW_ICON)
    })

    it('draws the six kinds in the order sent with their own icons', () => {
      const { tree } = approve()
      expect(rowIcons(tree)).toEqual(HCP_APPROVAL_VIEW.rowKinds.map((kind) => kind && HCP_ROW_ICONS[kind]))
    })

    it('keeps each icon with its kind when the VTA sends the kinds in another order, or repeats one', () => {
      const kinds: HcpApprovalView['rowKinds'] = [...HCP_EFFECT_KINDS].reverse()
      kinds.splice(3, 0, 'hcpCategory', 'hcpPurpose')
      const { tree } = approve({ view: withRows(kinds) })
      expect(rowIcons(tree)).toEqual(kinds.map((kind) => kind && HCP_ROW_ICONS[kind]))
      // By position, the first row (the directives) would have taken the client's icon.
      expect(rowIcons(tree)[0]).toBe(HCP_ROW_ICONS.hcpDirectives)
    })

    // control: the icons above are read from the rows, so a row Keyring has no kind for does show the plain dot.
    it('control: a kind Keyring does not know takes the plain dot, beside known ones', () => {
      const { tree } = approve({ view: withRows(['hcpClient', null, 'hcpGrantTerm']) })
      expect(rowIcons(tree)).toEqual([HCP_ROW_ICONS.hcpClient, HCP_UNKNOWN_ROW_ICON, HCP_ROW_ICONS.hcpGrantTerm])
    })
  })

  describe('"not signing in" is Keyring\'s own line on every consent, outside the VTA\'s rows', () => {
    const NOT_SIGN_IN = en('ApproveNotSignIn')
    const lineOf = (tree: ReturnType<typeof show>) => textsOf(tree.getByTestId(id('HcpApproveNotSignIn')))
    const rowTexts = (tree: ReturnType<typeof show>) =>
      tree.queryAllByTestId(id('HcpApproveRow')).flatMap((row) => textsOf(row))

    it.each<[string, Pick<HcpApprovalView, 'rows' | 'rowKinds'>]>([
      ['the six §5.1 kinds', HCP_APPROVAL_VIEW],
      ['no rows at all', { rows: [], rowKinds: [] }],
      ['only a kind Keyring does not know', { rows: ['Something new.'], rowKinds: [null] }],
      [
        'the six kinds and an unknown one',
        { rows: [...HCP_APPROVAL_VIEW.rows, 'Something new.'], rowKinds: [...HCP_APPROVAL_VIEW.rowKinds, null] },
      ],
    ])('draws it once, and never as a row, for %s', (_, rows) => {
      const { tree } = approve({ view: { ...HCP_APPROVAL_VIEW, ...rows } })
      expect(lineOf(tree)).toEqual([NOT_SIGN_IN])
      expect(tree.getAllByText(NOT_SIGN_IN)).toHaveLength(1)
      expect(tree.queryAllByTestId(id('HcpApproveRow'))).toHaveLength(rows.rows.length)
      expect(rowTexts(tree)).toEqual(rows.rows)
    })

    // control: the row query above does find a row with these very words when the VTA sends them (an older VTA's
    // retired effect): it is drawn verbatim as a row, and Keyring's own line still stands apart from it.
    it("control: a VTA row with the same words is a row, and Keyring's line is still drawn on its own", () => {
      const view = { ...HCP_APPROVAL_VIEW, rows: [NOT_SIGN_IN], rowKinds: [null] }
      const { tree } = approve({ view })
      expect(rowTexts(tree)).toEqual([NOT_SIGN_IN])
      expect(lineOf(tree)).toEqual([NOT_SIGN_IN])
      expect(tree.getAllByText(NOT_SIGN_IN)).toHaveLength(2)
    })

    it('draws no empty rows card when there are no rows', () => {
      const { tree } = approve({ view: { ...HCP_APPROVAL_VIEW, rows: [], rowKinds: [] } })
      expect(tree.queryByTestId(id('HcpApproveRows'))).toBeNull()
      // control: with rows, the card is there and holds them.
      const { tree: withRows } = approve()
      expect(withRows.getByTestId(id('HcpApproveRows'))).toBeTruthy()
    })
  })

  describe("every line's icon is decoration, hidden from screen readers on both platforms", () => {
    const LINES = ['HcpApproveRow', 'HcpApprovePurposeAllowed', 'HcpApproveNotSignIn']
    const view: HcpApprovalView = {
      ...HCP_APPROVAL_VIEW,
      purposesAllowed: { key: 'ApproveAllowsPurposes', params: { name: 'Notes helper' }, rows: ['For research.'] },
    }

    it('hides the icon of every row, purpose and the "not signing in" line (iOS and Android)', () => {
      const { tree } = approve({ view })
      const lines = LINES.flatMap((key) => tree.getAllByTestId(id(key)))
      expect(lines).toHaveLength(HCP_APPROVAL_VIEW.rows.length + 2)
      for (const line of lines) {
        const icon = line.findByType(Icon)
        expect(icon.props.accessibilityElementsHidden).toBe(true)
        expect(icon.props.importantForAccessibility).toBe('no-hide-descendants')
      }
    })

    // control: only the icon is hidden; each line itself is one accessible element whose words are found.
    it('control: each line stays accessible, and its words are found', () => {
      const { tree } = approve({ view })
      for (const key of LINES) {
        for (const line of tree.getAllByTestId(id(key))) {
          expect(line.props.accessible).toBe(true)
          expect(line.props.importantForAccessibility).toBeUndefined()
        }
      }
      expect(tree.getByText('For research.')).toBeTruthy()
      expect(tree.getByText(en('ApproveNotSignIn'))).toBeTruthy()
    })
  })

  describe('the purposes approving allows, when the request named none', () => {
    const allows = {
      key: 'ApproveAllowsPurposes' as const,
      params: { name: 'Notes helper' },
      rows: ['For research.', 'For your diet.'],
    }

    it('draws the line and each purpose summary verbatim, apart from the rows, with the purpose icon', () => {
      const { tree } = approve({ view: { ...HCP_APPROVAL_VIEW, purposesAllowed: allows } })
      const block = tree.getByTestId(id('HcpApprovePurposesAllowed'))
      expect(textsOf(block)).toEqual([en('ApproveAllowsPurposes', { name: 'Notes helper' }), ...allows.rows])
      const purposes = tree.getAllByTestId(id('HcpApprovePurposeAllowed'))
      expect(purposes.map((p) => p.findByType(Icon).props.name)).toEqual([
        HCP_ROW_ICONS.hcpPurpose,
        HCP_ROW_ICONS.hcpPurpose,
      ])
      expect(tree.getAllByTestId(id('HcpApproveRow'))).toHaveLength(HCP_APPROVAL_VIEW.rows.length)
      expect(tree.getByTestId(id('HcpApproveNotSignIn'))).toBeTruthy()
    })

    it('draws it after the rows and before Keyring\'s "not signing in" line, the warning and Approve', () => {
      const { tree } = approve({ view: { ...HCP_APPROVAL_VIEW, purposesAllowed: allows } })
      expect(textsOf(tree.toJSON())).toEqual([
        en('ApproveTitle', { name: 'Notes helper' }),
        ...HCP_APPROVAL_VIEW.rows,
        en('ApproveAllowsPurposes', { name: 'Notes helper' }),
        ...allows.rows,
        en('ApproveNotSignIn'),
        en('ApproveOwnTerminal'),
        en('Approve'),
      ])
    })

    it('names the agent with the name the person gave (the prop), as the title does', () => {
      const view = { ...HCP_APPROVAL_VIEW, purposesAllowed: { ...allows, params: { name: 'Request name' } } }
      const { tree } = approve({ name: 'My notes', view })
      expect(tree.getByText(en('ApproveAllowsPurposes', { name: 'My notes' }))).toBeTruthy()
      // control: the other name, the one in the view's params, is drawn nowhere.
      expect(tree.queryByText(en('ApproveAllowsPurposes', { name: 'Request name' }))).toBeNull()
    })

    // control: a request that names its purpose has no such block, and none of its words.
    it('control: draws nothing of it when the view has no purposesAllowed', () => {
      const { tree } = approve()
      expect(tree.queryByTestId(id('HcpApprovePurposesAllowed'))).toBeNull()
      expect(tree.queryByText(en('ApproveAllowsPurposes', { name: 'Notes helper' }))).toBeNull()
    })
  })
})

describe('HcpConnectFlowView', () => {
  const flow = (state: HcpApproveState) => {
    const props: HcpConnectFlowViewProps = {
      state,
      name: 'Notes helper',
      until: '14:30',
      confirm: jest.fn(async () => true),
      onApprove: jest.fn(),
      onSubmitNumber: jest.fn(),
      onCancel: jest.fn(),
      onClose: jest.fn(),
      onSeeDetails: jest.fn(),
    }
    return { props, tree: show(<HcpConnectFlowView {...props} />) }
  }

  it.each([[{ state: 'idle' } as const], [{ state: 'waiting' } as const]])(
    '%o draws a busy spinner with no words and nothing to press',
    (state) => {
      const { tree } = flow(state)
      const view = tree.getByTestId(id('HcpConnectWaiting'))
      expect(view.props.accessibilityState).toEqual({ busy: true })
      expect(tree.queryAllByRole('button')).toHaveLength(0)
      expect(tree.queryAllByText(/./)).toHaveLength(0)
    }
  )

  it('numberEntry draws the base number step with four cells, and sends the digits once', async () => {
    const { props, tree } = flow({ state: 'numberEntry' })
    expect(tree.getByText('ConnectedAgents.NumberBodyFourDigits')).toBeTruthy()
    expect(tree.getAllByTestId(id('ConnectNumberCell'), { includeHiddenElements: true })).toHaveLength(4)
    fireEvent.changeText(tree.getByTestId(id('ConnectNumberField')), '2644')
    fireEvent.press(tree.getByTestId(id('ConnectNumberContinue')))
    fireEvent.press(tree.getByTestId(id('ConnectNumberContinue')))
    expect(props.onSubmitNumber).toHaveBeenCalledTimes(1)
    expect(props.onSubmitNumber).toHaveBeenCalledWith('2644')
    fireEvent.press(tree.getByTestId(id('ConnectNumberCancel')))
    expect(props.onCancel).toHaveBeenCalledTimes(1)
  })

  it('approve draws HcpApproveView, and Approve goes through the check', async () => {
    const { props, tree } = flow({ state: 'approve', view: HCP_APPROVAL_VIEW })
    expect(tree.getByTestId(id('HcpApprove'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityState.disabled).toBe(false)
    fireEvent.press(tree.getByTestId(id('HcpApproveButton')))
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
    expect(props.confirm).toHaveBeenCalledTimes(1)
  })

  it('approving draws HcpApproveView busy, its button disabled', async () => {
    const { props, tree } = flow({ state: 'approving', view: HCP_APPROVAL_VIEW })
    expect(tree.getByTestId(id('HcpApprove'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityState.disabled).toBe(true)
    fireEvent.press(tree.getByTestId(id('HcpApproveButton')))
    await act(async () => undefined)
    expect(props.confirm).not.toHaveBeenCalled()
  })

  it('approved draws Done with "See details", and no chat or "Keep it connected"', () => {
    const { props, tree } = flow({ state: 'approved', view: HCP_APPROVAL_VIEW })
    expect(tree.getByTestId(id('ConnectConnected'))).toBeTruthy()
    expect(tree.queryByTestId(id('ConnectOpenChat'))).toBeNull()
    expect(tree.queryByTestId(id('ConnectKeepConnected'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('ConnectSeeDetails')))
    expect(props.onSeeDetails).toHaveBeenCalledTimes(1)
  })

  it.each<[string, HcpApproveState, string]>([
    ['expired', { state: 'expired', message: { key: 'CodeExpired' } }, en('CodeExpired')],
    ['wrongNumber', { state: 'wrongNumber', message: { key: 'WrongNumber' } }, en('WrongNumber')],
    [
      'locked',
      { state: 'locked', minutes: 7, message: { key: 'Locked', params: { n: '7' } } },
      en('Locked', { n: '7' }),
    ],
    [
      'failed, not approved',
      { state: 'failed', error: 'x', message: { key: 'ApproveNotApproved' } },
      en('ApproveNotApproved'),
    ],
    [
      'failed, not recorded',
      { state: 'failed', error: 'x', message: { key: 'ApproveNotRecorded', params: { name: 'Notes helper' } } },
      en('ApproveNotRecorded', { name: 'Notes helper' }),
    ],
    ['failed, declined', { state: 'failed', error: 'x', message: { key: 'ApproveDeclined' } }, en('ApproveDeclined')],
    [
      'failed, answered elsewhere',
      { state: 'failed', error: 'x', message: { key: 'ApproveAnsweredElsewhere' } },
      en('ApproveAnsweredElsewhere'),
    ],
  ])('%s draws one notice with its own words, and Close', (_, state, words) => {
    const { props, tree } = flow(state)
    expect(tree.getByTestId(id('HcpConnectEnd'))).toBeTruthy()
    expect(tree.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(words)
    expect(tree.getAllByRole('button')).toHaveLength(1)
    fireEvent.press(tree.getByTestId(id('HcpConnectEndClose')))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it('failed never shows the error text', () => {
    const { tree } = flow({ state: 'failed', error: 'vta said 503', message: { key: 'ApproveDeclined' } })
    expect(tree.queryByText(/503/)).toBeNull()
  })

  it('cancelled draws nothing: the caller has closed', () => {
    const { tree } = flow({ state: 'cancelled', message: { key: 'ApproveCancelled' } })
    expect(tree.toJSON()).toBeNull()
  })

  it('draws in the language the app shows', () => {
    // The module object the views read (the test's react-i18next mock), not a namespace copy of it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const i18nModule = require('react-i18next') as typeof reactI18next
    const spy = jest.spyOn(i18nModule, 'useTranslation').mockReturnValue({
      t: (key: string) => key,
      i18n: { language: 'fr-FR' },
    } as unknown as ReturnType<typeof reactI18next.useTranslation>)
    try {
      const { tree } = flow({ state: 'expired', message: { key: 'CodeExpired' } })
      expect(tree.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(hcpText('CodeExpired', 'fr'))
    } finally {
      spy.mockRestore()
    }
  })

  it('imports no logic action: types only from the flow', () => {
    for (const file of ['HcpApproveView.tsx', 'HcpConnectFlowView.tsx', 'useHcpCopy.ts']) {
      const source = readFileSync(path.join(__dirname, '..', file), 'utf8')
      // A value import from track C's hcp/ logic (a sibling of screens/, other than the copy) or the module's own logic
      // (a file directly under connected-agents/, not its screens/ or components/).
      const logic = [
        ...source.matchAll(
          /^import (?!type )[^\n]*from '(\.\.\/(?!copy')[\w]+|\.\.\/\.\.\/(?!screens\/|components\/)[\w]+)'/gm
        ),
      ].map((m) => m[0])
      expect({ file, logic }).toEqual({ file, logic: [] })
    }
  })
})

describe('hcpLanguageOf and useHcpCopy', () => {
  it.each([
    ['fr-FR', 'fr'],
    ['fr', 'fr'],
    ['pt-BR', 'ptBr'],
    ['pt', 'ptBr'],
    ['de', 'en'],
    ['en-GB', 'en'],
    ['', 'en'],
  ])('maps %s to %s', (language, lang) => {
    expect(hcpLanguageOf(language)).toBe(lang)
  })

  it("fills a string's parameters in the app's language", () => {
    const { result } = renderHook(() => useHcpCopy())
    expect(result.current('Locked', { n: '3' })).toBe('Too many wrong numbers. Try again in 3 minutes.')
  })
})

describe('the HCP word source', () => {
  it('maps an Hcp.Locked text with a number back to Hcp.Locked', () => {
    expect(HCP_WORD_SOURCE.wordOf(en('Locked', { n: '12' }))).toBe('Hcp.Locked')
    expect(HCP_WORD_SOURCE.wordOf(en('ApproveTitle', { name: 'Notes helper' }))).toBe('Hcp.ApproveTitle')
    expect(HCP_WORD_SOURCE.wordOf('Approve')).toBe('Hcp.Approve')
  })

  // control: a name, and a row that is the VTA's data, map to nothing.
  it('control: "Some name" and an effect summary map to nothing', () => {
    expect(HCP_WORD_SOURCE.wordOf('Some name')).toBeUndefined()
    for (const row of HCP_APPROVAL_VIEW.rows) expect(HCP_WORD_SOURCE.wordOf(row)).toBeUndefined()
    // A text that only starts like a word is not that word.
    expect(HCP_WORD_SOURCE.wordOf('Approve now')).toBeUndefined()
  })

  it('says which ids exist', () => {
    expect(HCP_WORD_SOURCE.prefix).toBe('Hcp.')
    expect(HCP_WORD_SOURCE.exists('Hcp.Locked')).toBe(true)
    expect(HCP_WORD_SOURCE.exists('Hcp.NotAKey')).toBe(false)
    expect(HCP_WORD_SOURCE.exists('Hcp.toString')).toBe(false)
  })

  it('builds on HCP_COPY without throwing', () => {
    expect(() => buildHcpWordSource(HCP_COPY)).not.toThrow()
  })

  it('throws, naming both keys, on two keys with the same English text', () => {
    expect(() => buildHcpWordSource({ First: { en: 'Try again.' }, Second: { en: 'Try again.' } })).toThrow(
      /Hcp\.First.*Hcp\.Second/
    )
  })

  it('throws, naming both keys, when one template matches the other', () => {
    expect(() =>
      buildHcpWordSource({ Plain: { en: 'Revoke "Notes"?' }, Template: { en: 'Revoke "{{name}}"?' } })
    ).toThrow(/Hcp\.Plain.*Hcp\.Template/)
    expect(() =>
      buildHcpWordSource({ A: { en: 'Hello {{who}}.' }, B: { en: 'Hello {{who}} and {{other}}.' } })
    ).toThrow(/Hcp\.A.*Hcp\.B/)
    // Control: texts that only share a start do not count.
    expect(() => buildHcpWordSource({ A: { en: 'Revoke' }, B: { en: 'Revoke "{{name}}"?' } })).not.toThrow()
  })

  it('throws, naming the string and both keys, when two templates both match one rendered string', () => {
    // Neither template matches the other's text, so the table builds; "Hello y x" fits both.
    const source = buildHcpWordSource({ A: { en: 'Hello {{a}} x' }, B: { en: 'Hello y {{b}}' } })
    expect(() => source.wordOf('Hello y x')).toThrow(/"Hello y x".*Hcp\.A.*Hcp\.B/)
    // Control: a string only one of them fits is that one's word, and a string neither fits is no word.
    expect(source.wordOf('Hello z x')).toBe('Hcp.A')
    expect(source.wordOf('Hello y z')).toBe('Hcp.B')
    expect(source.wordOf('Goodbye')).toBeUndefined()
  })

  it('treats regular-expression characters in a text literally', () => {
    const source = buildHcpWordSource({ Odd: { en: 'Cost (1+1) is $2?' } })
    expect(source.wordOf('Cost (1+1) is $2?')).toBe('Hcp.Odd')
    expect(source.wordOf('Cost 11 is $2?')).toBeUndefined()
  })
})
