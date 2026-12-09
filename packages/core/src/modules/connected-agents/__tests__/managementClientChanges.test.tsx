/**
 * Add, remove, make main and cancel removal on the "Phones that answer for you" card, over the real hook
 * (`useManagementClient`) and card with a fake VTA port that keeps its own list: each action sends the one `set` the
 * spec names, the list drawn afterwards is the VTA's (a second `get`), the first set is never sent unasked, and every
 * refusal of `set` ends in its own line with the list left as it was.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import ManagementClientCard from '../components/ManagementClientCard'
import { HcpPortsProvider, type HcpPorts } from '../hcp/hooks'
import { addCandidates, MC_ERRORS, type McCandidate } from '../hcp/managementClient'
import { failureLine } from '../hcp/managementClientCopy'
import { HCP_MANAGEMENT_CLIENT_GET, HCP_MANAGEMENT_CLIENT_SET } from '../hcp/types'
import { resetManagementClientRun, useManagementClient } from '../hcp/useManagementClient'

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
const THIRD = 'did:peer:2.Vz6MkThirdPhoneLongTermKeyCCCC'
const T0 = '2026-12-06T10:00:00Z'
const id = (key: string) => testIdWithKey(key)

type Pending = { did: string; requestedBy: string; requestedAt: string; effectiveAt: string; compromised: boolean }

/** A VTA that keeps its list and refuses what `refuse` names (once, for the next `set`). */
function fakeVta(keys: string[], pending: Pending[] = [], source: 'none' | 'store' = 'store') {
  const vta = {
    keys,
    pending,
    source,
    refuse: undefined as string | undefined,
    sets: [] as Record<string, unknown>[],
    gets: 0,
  }
  const key = (did: string) => ({ did, addedAt: T0, addedBy: PHONE })
  const port = {
    supportedTypes: async () => [HCP_MANAGEMENT_CLIENT_GET, HCP_MANAGEMENT_CLIENT_SET],
    task: async (type: string, payload: Record<string, unknown>) => {
      if (type === HCP_MANAGEMENT_CLIENT_GET) {
        vta.gets += 1
        return {
          managementClient: vta.keys[0] ?? null,
          keys: vta.keys.map(key),
          maxKeys: 8,
          removalDelaySeconds: 86400,
          maxPendingRemovals: 8,
          pendingRemovals: vta.pending,
          formerKeys: [],
          source: vta.source,
        }
      }
      vta.sets.push(payload)
      if (vta.refuse) {
        const code = vta.refuse
        vta.refuse = undefined
        throw Object.assign(new Error(code), { name: 'VtiRefusal', code })
      }
      const did = payload.did as string
      switch (payload.action) {
        case 'set':
          vta.keys = [did]
          vta.source = 'store'
          break
        case 'add':
          vta.keys = [...vta.keys, did]
          break
        case 'primary':
          vta.keys = [did, ...vta.keys.filter((k) => k !== did)]
          break
        case 'remove':
          if (did === PHONE) vta.keys = vta.keys.filter((k) => k !== did)
          else
            vta.pending = [
              ...vta.pending,
              {
                did,
                requestedBy: PHONE,
                requestedAt: T0,
                effectiveAt: '2026-12-07T10:00:00Z',
                compromised: payload.compromised === true,
              },
            ]
          break
        case 'cancelRemoval':
          vta.pending = vta.pending.filter((p) => p.did !== did)
          break
      }
      return {
        managementClient: vta.keys[0],
        keys: vta.keys.map(key),
        source: 'store',
        changed: true,
        ...(vta.pending.length > 0 ? { pendingRemovals: vta.pending } : {}),
      }
    },
  }
  return { vta, port }
}

let candidates: McCandidate[] | 'failed' | undefined
const opened = jest.fn()

const Harness: React.FC = () => {
  const mc = useManagementClient()
  return (
    <ManagementClientCard
      result={mc.view.phase === 'done' ? mc.view.result : undefined}
      phoneDid={PHONE}
      failure={mc.failure}
      busy={mc.busy}
      onNamePhone={() => void mc.nameThisPhone()}
      onTryAgain={() => void mc.refresh()}
      candidates={candidates}
      onOpenAdd={opened}
      onAdd={(did) => void mc.change('add', did)}
      onRemove={(did, options) => void mc.change('remove', did, options)}
      onMakeMain={(did) => void mc.change('primary', did)}
      onCancelRemoval={(did) => void mc.change('cancelRemoval', did)}
      formatTime={() => 'tomorrow'}
    />
  )
}

async function draw(vtaState: ReturnType<typeof fakeVta>) {
  const ports = { port: vtaState.port, session: { getState: () => ({ managerDid: PHONE }) }, vtaDid: 'did:web:vta' }
  const view = render(
    <BasicAppContext>
      <HcpPortsProvider ports={ports as unknown as HcpPorts}>
        <Harness />
      </HcpPortsProvider>
    </BasicAppContext>
  )
  await waitFor(() => expect(vtaState.vta.gets).toBeGreaterThan(0))
  await waitFor(() => view.getByTestId(id('MgmtClientCard')))
  return view
}

const press = async (view: ReturnType<typeof render>, testId: string) => {
  await act(async () => {
    fireEvent.press(view.getByTestId(id(testId)))
  })
}

beforeEach(() => {
  resetManagementClientRun()
  candidates = undefined
  opened.mockClear()
})

describe('the first set', () => {
  it('is never sent unasked; the card button sends one set', async () => {
    const fake = fakeVta([], [], 'none')
    const view = await draw(fake)
    expect(fake.vta.sets).toEqual([])
    await press(view, 'MgmtClientNamePhone')
    expect(fake.vta.sets).toEqual([{ did: PHONE, action: 'set' }])
    await waitFor(() => view.getByTestId(id(`MgmtClientKey-${PHONE}`)))
    expect(view.queryByTestId(id('MgmtClientNamePhone'))).toBeNull()
  })
})

describe('the actions', () => {
  it('add: opens the picker, sends one add for the one picked, and draws the new list', async () => {
    candidates = [{ did: OTHER, name: 'Second phone' }]
    const fake = fakeVta([PHONE])
    const view = await draw(fake)
    await press(view, 'MgmtClientAdd')
    expect(opened).toHaveBeenCalledTimes(1)
    expect(fake.vta.sets).toEqual([])
    await press(view, `MgmtClientAddPick-${OTHER}`)
    expect(fake.vta.sets).toEqual([{ did: OTHER, action: 'add' }])
    await waitFor(() => view.getByTestId(id(`MgmtClientKey-${OTHER}`)))
    expect(view.queryByTestId(id('MgmtClientAddPanel'))).toBeNull()
  })

  it('add: says when the phones are being read, none can be added, or they could not be read; sends nothing', async () => {
    const fake = fakeVta([PHONE])
    const view = await draw(fake)
    await press(view, 'MgmtClientAdd')
    expect(view.queryByTestId(id('MgmtClientAddLooking'))).not.toBeNull()
    candidates = []
    view.rerender(
      <BasicAppContext>
        <HcpPortsProvider
          ports={
            {
              port: fake.port,
              session: { getState: () => ({ managerDid: PHONE }) },
              vtaDid: 'did:web:vta',
            } as unknown as HcpPorts
          }
        >
          <Harness />
        </HcpPortsProvider>
      </BasicAppContext>
    )
    expect(view.queryByTestId(id('MgmtClientAddNone'))).not.toBeNull()
    await press(view, 'MgmtClientAddCancel')
    expect(view.queryByTestId(id('MgmtClientAddPanel'))).toBeNull()
    expect(fake.vta.sets).toEqual([])
  })

  it('remove another phone: asks first with the wait, then sends one remove; the removal shows with Cancel removal', async () => {
    const fake = fakeVta([PHONE, OTHER])
    const view = await draw(fake)
    await press(view, `MgmtClientRemove-${OTHER}`)
    expect(fake.vta.sets).toEqual([])
    expect(view.getByTestId(id('MgmtClientRemovePanel'))).toBeTruthy()
    expect(view.queryByText(/hours=24/)).not.toBeNull()
    await press(view, 'MgmtClientRemoveConfirm')
    expect(fake.vta.sets).toEqual([{ did: OTHER, action: 'remove' }])
    await waitFor(() => view.getByTestId(id(`MgmtClientRemoving-${OTHER}`)))
    expect(view.getByTestId(id(`MgmtClientCancelRemoval-${OTHER}`))).toBeTruthy()
    expect(view.queryByTestId(id(`MgmtClientRemove-${OTHER}`))).toBeNull()
  })

  it('remove: Cancel in the question sends nothing', async () => {
    const fake = fakeVta([PHONE, OTHER])
    const view = await draw(fake)
    await press(view, `MgmtClientRemove-${OTHER}`)
    await press(view, 'MgmtClientRemoveCancel')
    expect(fake.vta.sets).toEqual([])
    expect(view.queryByTestId(id('MgmtClientRemovePanel'))).toBeNull()
  })

  it('remove as lost: one remove with compromised true and no instant', async () => {
    const fake = fakeVta([PHONE, OTHER])
    const view = await draw(fake)
    await press(view, `MgmtClientRemove-${OTHER}`)
    await press(view, 'MgmtClientRemoveLost')
    expect(fake.vta.sets).toEqual([{ did: OTHER, action: 'remove', compromised: true }])
  })

  it('remove this phone: asks, says it leaves at once, offers no lost option, sends a remove for this phone', async () => {
    const fake = fakeVta([PHONE, OTHER])
    const view = await draw(fake)
    await press(view, `MgmtClientRemove-${PHONE}`)
    expect(view.queryByTestId(id('MgmtClientRemoveLost'))).toBeNull()
    await press(view, 'MgmtClientRemoveConfirm')
    expect(fake.vta.sets).toEqual([{ did: PHONE, action: 'remove' }])
  })

  it('make main: one primary for the one chosen, and it is marked after', async () => {
    const fake = fakeVta([PHONE, OTHER])
    const view = await draw(fake)
    expect(view.queryByTestId(id(`MgmtClientMakeMain-${PHONE}`))).toBeNull()
    await press(view, `MgmtClientMakeMain-${OTHER}`)
    expect(fake.vta.sets).toEqual([{ did: OTHER, action: 'primary' }])
    await waitFor(() =>
      expect(view.getByTestId(id(`MgmtClientKey-${OTHER}`)).props.children.join('')).toContain(
        'ConnectedAgents.MgmtClientMain'
      )
    )
  })

  it('cancel removal: one cancelRemoval, and the removal line goes', async () => {
    const pending = [
      { did: OTHER, requestedBy: PHONE, requestedAt: T0, effectiveAt: '2026-12-07T10:00:00Z', compromised: false },
    ]
    const fake = fakeVta([PHONE, OTHER], pending)
    const view = await draw(fake)
    await press(view, `MgmtClientCancelRemoval-${OTHER}`)
    expect(fake.vta.sets).toEqual([{ did: OTHER, action: 'cancelRemoval' }])
    await waitFor(() => expect(view.queryByTestId(id(`MgmtClientRemoving-${OTHER}`))).toBeNull())
  })

  it('offers no change where this phone is not on the list', async () => {
    const fake = fakeVta([OTHER])
    const view = await draw(fake)
    expect(view.queryByTestId(id('MgmtClientAdd'))).toBeNull()
    expect(view.queryByTestId(id(`MgmtClientRemove-${OTHER}`))).toBeNull()
    expect(view.queryByTestId(id(`MgmtClientMakeMain-${OTHER}`))).toBeNull()
  })
})

describe('the refusals', () => {
  const run = async (
    name: string,
    then: (view: ReturnType<typeof render>, fake: ReturnType<typeof fakeVta>) => Promise<void>,
    keys = [PHONE, OTHER]
  ) => {
    const fake = fakeVta(keys)
    candidates = [{ did: THIRD }]
    const view = await draw(fake)
    fake.vta.refuse = `hcp/management-client/set:${name}`
    await then(view, fake)
    return { view, fake }
  }

  it.each(MC_ERRORS)('%s: its own line, and the list is as it was', async (name) => {
    const { view, fake } = await run(name, async (v) => {
      await press(v, `MgmtClientMakeMain-${OTHER}`)
    })
    await waitFor(() => expect(view.getByTestId(id('MgmtClientLine'))).toBeTruthy())
    expect(view.getByTestId(id('MgmtClientLine')).props.children).toBe(
      (() => {
        const line = failureLine({ ok: false, error: name, refused: name }, 8)
        return line.values ? `${line.key}(max=8)` : line.key
      })()
    )
    expect(fake.vta.keys).toEqual([PHONE, OTHER])
  })

  it.each([
    ['tooManyKeys', 'add'],
    ['notEligible', 'add'],
    ['lastKey', 'remove'],
    ['notListed', 'remove'],
    ['removalPending', 'remove'],
    ['tooManyPendingRemovals', 'remove'],
  ])('%s on %s reaches the person from the button that caused it', async (name, what) => {
    const { view } = await run(name, async (v) => {
      if (what === 'add') {
        await press(v, 'MgmtClientAdd')
        await press(v, `MgmtClientAddPick-${THIRD}`)
      } else {
        await press(v, `MgmtClientRemove-${OTHER}`)
        await press(v, 'MgmtClientRemoveConfirm')
      }
    })
    await waitFor(() => view.getByTestId(id('MgmtClientLine')))
  })

  it('noPendingRemoval on Cancel removal', async () => {
    const pending = [
      { did: OTHER, requestedBy: PHONE, requestedAt: T0, effectiveAt: '2026-12-07T10:00:00Z', compromised: false },
    ]
    const fake = fakeVta([PHONE, OTHER], pending)
    const view = await draw(fake)
    fake.vta.refuse = 'hcp/management-client/set:noPendingRemoval'
    await press(view, `MgmtClientCancelRemoval-${OTHER}`)
    await waitFor(() =>
      expect(view.getByTestId(id('MgmtClientLine')).props.children).toBe('ConnectedAgents.MgmtClientNoPendingRemoval')
    )
  })

  it('a second tap while one is on its way sends nothing more', async () => {
    const fake = fakeVta([PHONE, OTHER])
    const view = await draw(fake)
    await act(async () => {
      fireEvent.press(view.getByTestId(id(`MgmtClientMakeMain-${OTHER}`)))
      fireEvent.press(view.getByTestId(id(`MgmtClientMakeMain-${OTHER}`)))
    })
    expect(fake.vta.sets).toHaveLength(1)
  })
})

describe('addCandidates', () => {
  const device = (did: string, change: Record<string, unknown> = {}) => ({
    did,
    source: 'aclOnly' as const,
    isThisPhone: false,
    accessRevoked: false,
    wipePending: false,
    ...change,
  })
  it('lists full administrators not on the list, not revoked, not this phone', () => {
    const devices = [
      device(PHONE, { isThisPhone: true }),
      device(OTHER, { displayName: 'Second phone' }),
      device(THIRD, { limitedAccess: true }),
      device('did:key:z6MkRevoked', { accessRevoked: true }),
      device('did:key:z6MkListed'),
      device('did:key:z6MkLabelled', { label: 'Laptop' }),
    ]
    expect(addCandidates(devices, [{ did: 'did:key:z6MkListed', addedAt: null, addedBy: null }], PHONE)).toEqual([
      { did: OTHER, name: 'Second phone' },
      { did: 'did:key:z6MkLabelled', name: 'Laptop' },
    ])
  })
})
