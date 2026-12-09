/**
 * The "Phones that answer for you" card: it draws the keys the VTA lists with this phone and the main one marked, a
 * removal that waits with its date, and the one line each state or refusal gets; it draws nothing where the VTA does not
 * serve the tasks; "Make this phone answer for you" is offered only where nobody is named or the first set failed.
 */
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import ManagementClientCard, { shortDid } from '../components/ManagementClientCard'
import type { McEnsure, McState } from '../hcp/managementClient'
import { ensureLine, failureLine } from '../hcp/managementClientCopy'
import { MC_ERRORS, readManagementClient } from '../hcp/managementClient'
import { readFileSync } from 'fs'
import { join } from 'path'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('react-i18next', () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values && Object.keys(values).length > 0
      ? `${key}(${Object.entries(values)
          .map(([k, v]) => `${k}=${v}`)
          .join(',')})`
      : key
  return {
    useTranslation: () => ({ t, i18n: { language: 'en', t, changeLanguage: () => new Promise(() => {}) } }),
    initReactI18next: { type: '3rdParty', init: jest.fn() },
    Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  }
})

const PHONE = 'did:peer:2.Vz6MkPhoneOwnLongTermKeyAAAA'
const OTHER = 'did:peer:2.Vz6MkSecondPhoneLongTermKeyBBBB'
const id = (key: string) => testIdWithKey(key)
const state = (change: Partial<McState> = {}): McState => ({
  primary: PHONE,
  keys: [{ did: PHONE, addedAt: null, addedBy: null }],
  maxKeys: 8,
  removalDelaySeconds: 86400,
  maxPendingRemovals: 8,
  pendingRemovals: [],
  source: 'store',
  ...change,
})
const draw = (props: React.ComponentProps<typeof ManagementClientCard>) =>
  render(
    <BasicAppContext>
      <ManagementClientCard {...props} />
    </BasicAppContext>
  )

describe('ManagementClientCard', () => {
  it('draws nothing where the tasks are not served or nothing is asked yet', () => {
    expect(draw({ result: { kind: 'notServed' } }).queryByTestId(id('MgmtClientCard'))).toBeNull()
    expect(draw({}).queryByTestId(id('MgmtClientCard'))).toBeNull()
  })

  it('marks this phone, and the main one only where there are several', () => {
    const one = draw({ result: { kind: 'listed', set: false, state: state() }, phoneDid: PHONE })
    expect(one.getByTestId(id(`MgmtClientKey-${PHONE}`)).props.children.join('')).toBe(
      'ConnectedAgents.MgmtClientThisPhone'
    )
    const two = draw({
      result: {
        kind: 'listed',
        set: false,
        state: state({
          keys: [
            { did: PHONE, addedAt: null, addedBy: null },
            { did: OTHER, addedAt: null, addedBy: PHONE },
          ],
        }),
      },
      phoneDid: PHONE,
    })
    expect(two.getByTestId(id(`MgmtClientKey-${PHONE}`)).props.children.join('')).toContain(
      'ConnectedAgents.MgmtClientMain'
    )
    expect(two.getByTestId(id(`MgmtClientKey-${OTHER}`)).props.children.join('')).toBe(shortDid(OTHER))
  })

  it('shows a removal that waits, with its date', () => {
    const pending = {
      did: OTHER,
      requestedBy: PHONE,
      requestedAt: '2026-12-06T10:00:00Z',
      effectiveAt: '2026-12-07T10:00:00Z',
      compromised: false,
    }
    const card = draw({
      result: {
        kind: 'listed',
        set: false,
        state: state({
          keys: [
            { did: PHONE, addedAt: null, addedBy: null },
            { did: OTHER, addedAt: null, addedBy: PHONE },
          ],
          pendingRemovals: [pending],
        }),
      },
      phoneDid: PHONE,
      formatTime: () => 'tomorrow',
    })
    expect(card.getByTestId(id(`MgmtClientRemoving-${OTHER}`)).props.children).toContain('when=tomorrow')
  })

  it('offers "Make this phone answer for you" only where nobody is named or the first set failed, and sends once per tap', () => {
    const onNamePhone = jest.fn()
    const none = draw({
      result: { kind: 'none', state: state({ primary: null, keys: [], source: 'none' }) },
      onNamePhone,
    })
    expect(none.getByTestId(id('MgmtClientLine')).props.children).toBe('ConnectedAgents.MgmtClientNone')
    fireEvent.press(none.getByTestId(id('MgmtClientNamePhone')))
    expect(onNamePhone).toHaveBeenCalledTimes(1)
    for (const result of [
      { kind: 'config', state: state() },
      { kind: 'other', state: state() },
      { kind: 'listed', set: false, state: state() },
    ] as McEnsure[]) {
      expect(draw({ result, onNamePhone }).queryByTestId(id('MgmtClientNamePhone'))).toBeNull()
    }
  })

  it('says the config line is set, plainly, and gives the refusal reason after a tap', () => {
    const config = draw({ result: { kind: 'config', state: state({ source: 'config' }) } })
    expect(config.getByTestId(id('MgmtClientLine')).props.children).toBe('ConnectedAgents.MgmtClientConfig')
    const refused = draw({
      result: { kind: 'none', state: state({ primary: null, keys: [], source: 'none' }) },
      failure: { ok: false, error: 'notEligible', refused: 'hcp/management-client/set:notEligible' },
      onNamePhone: jest.fn(),
    })
    expect(refused.getByTestId(id('MgmtClientLine')).props.children).toBe('ConnectedAgents.MgmtClientNotEligible')
  })

  it('a get that failed offers Try again', () => {
    const onTryAgain = jest.fn()
    const card = draw({ result: { kind: 'getFailed', failure: { ok: false, unreachable: true } }, onTryAgain })
    fireEvent.press(card.getByTestId(id('MgmtClientTryAgain')))
    expect(onTryAgain).toHaveBeenCalledTimes(1)
  })
})

describe('the words', () => {
  it('every refusal has its own line, and an unknown code falls to the plain failure', () => {
    const keys = MC_ERRORS.map((error) => failureLine({ ok: false, error, refused: error }).key)
    expect(new Set(keys).size).toBeGreaterThanOrEqual(MC_ERRORS.length - 1)
    expect(failureLine({ ok: false, error: 'other', refused: 'x' }).key).toBe('ConnectedAgents.MgmtClientFailed')
    expect(failureLine({ ok: false, error: 'tooManyKeys', refused: 'x' }, 5).values).toEqual({ max: 5 })
  })
  it('a listed phone and an unserved VTA say nothing', () => {
    expect(ensureLine({ kind: 'listed', set: true, state: state() })).toBeUndefined()
    expect(ensureLine({ kind: 'notServed' })).toBeUndefined()
  })

  it('a configured line: no removal from an earlier list is drawn and no change is offered, only the config line', () => {
    const recorded = JSON.parse(
      readFileSync(
        join(__dirname, '..', 'hcp', '__tests__', 'fixtures', 'live-0.97.0', 'get-config-stale-store.json'),
        'utf8'
      )
    )
    const config = readManagementClient(recorded) as McState
    const me = config.keys[0].did
    const view = draw({
      result: { kind: 'listed', set: false, state: config },
      phoneDid: me,
      onAdd: jest.fn(),
      onOpenAdd: jest.fn(),
      onRemove: jest.fn(),
      onMakeMain: jest.fn(),
      onCancelRemoval: jest.fn(),
    })
    expect(view.queryByText(/MgmtClientRemoving/)).toBeNull()
    expect(view.queryByTestId(id('MgmtClientAdd'))).toBeNull()
    expect(view.queryByTestId(id(`MgmtClientRemove-${me}`))).toBeNull()
    expect(view.getByTestId(id('MgmtClientLine')).props.children).toBe('ConnectedAgents.MgmtClientConfig')
  })

  it('the alreadySet line never says another phone, or names a main one', () => {
    expect(ensureLine({ kind: 'other', state: state({ source: 'soleAdmin' }) })).toEqual({
      key: 'ConnectedAgents.MgmtClientOther',
    })
    expect(failureLine({ ok: false, error: 'alreadySet', refused: 'hcp/management-client/set:alreadySet' })).toEqual({
      key: 'ConnectedAgents.MgmtClientOther',
    })
  })

  it('removing the main phone from itself says the agent picks the next main one, not the person', () => {
    const keys = [
      { did: PHONE, addedAt: null, addedBy: null },
      { did: OTHER, addedAt: null, addedBy: PHONE },
    ]
    const view = draw({
      result: { kind: 'listed', set: false, state: state({ keys }) },
      phoneDid: PHONE,
      onRemove: jest.fn(),
    })
    fireEvent.press(view.getByTestId(id(`MgmtClientRemove-${PHONE}`)))
    expect(view.getByTestId(id('MgmtClientRemoveSelfMain'))).toBeTruthy()
    // Removing a phone that is not the main one says nothing of the kind.
    const second = draw({
      result: { kind: 'listed', set: false, state: state({ keys, primary: OTHER }) },
      phoneDid: PHONE,
      onRemove: jest.fn(),
    })
    fireEvent.press(second.getByTestId(id(`MgmtClientRemove-${PHONE}`)))
    expect(second.queryByTestId(id('MgmtClientRemoveSelfMain'))).toBeNull()
  })
})
