/**
 * My devices (own_agent_subtask.md §4; new-phone-new-device-plan.md §B): this
 * phone and the others that run the agent, each with its name, what it is and
 * when it was last seen; "Remove this phone" on the others, Rename on this
 * one. Removing a phone cuts its access and asks it to erase its copy; it
 * leaves the list.
 */
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet } from 'react-native'

import { useAgent } from '@bifold/react-hooks'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { listedAiAgents } from '../../connected-agents/listedAgents'
import { TAB_BAR_CLEARANCE } from '../screens/aboveTabBar'
import { vtaAgent } from '../module/vtaAgent'
import type { AgentDevice } from '../module/vtaDevices'
import { DeviceActionRefused } from '../module/vtaOwner'
import VtaDevices, { deviceKey, deviceNameKey } from '../screens/VtaDevices'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// The AI agents this phone lists on its own screen: none, unless a test says otherwise.
jest.mock('../../connected-agents/listedAgents', () => ({
  listedAiAgents: jest.fn(async () => ({ deviceIds: new Set(), dids: new Set() })),
}))

const THIS = 'did:peer:2.Vz6MkThisPhone00000001'
const OLD = 'did:peer:2.Vz6MkOldPhone000000002'
const PLUGIN = 'did:key:z6MkPlugin0000000003'
const id = (key: string) => testIdWithKey(key)

const device = (did: string, extra: Partial<AgentDevice> = {}): AgentDevice => ({
  did,
  source: 'registered',
  isThisPhone: false,
  accessRevoked: false,
  wipePending: false,
  ...extra,
})
const thisPhone = device(THIS, {
  isThisPhone: true,
  displayName: 'iPhone · added 28 Sep',
  platform: 'ios',
  kind: 'keyring',
})
const oldPhone = device(OLD, {
  displayName: 'iPhone · added 2 Aug',
  platform: 'ios',
  kind: 'keyring',
  lastSeenAt: new Date(Date.now() - 5 * 60_000).toISOString(),
})
const plugin = device(PLUGIN, { source: 'aclOnly', label: 'browser-plugin onboarding' })

const show = async () => {
  const tree = render(
    <BasicAppContext>
      <VtaDevices />
    </BasicAppContext>
  )
  await act(async () => undefined)
  return tree
}

beforeEach(() => {
  jest.restoreAllMocks()
  // Run the focus effect once, as a screen coming into view would, and keep it.
  ;(useFocusEffect as jest.Mock).mockImplementation((effect: () => void) => require('react').useEffect(effect, []))
  ;(useAgent as jest.Mock).mockReturnValue({ agent: {} })
  jest.spyOn(vtaAgent, 'canRotatePersonaKeys').mockResolvedValue('unknown')
})

describe('an AI agent among the devices', () => {
  const AGENT = 'did:key:z6MkAiAgent00000000004'
  const aiAgent = device(AGENT, {
    deviceId: 'dev-agent',
    displayName: 'Notes helper',
    limitedAccess: true,
    aiAgent: true,
  })
  const listing = (deviceIds: string[], dids: string[]) =>
    (listedAiAgents as jest.Mock).mockResolvedValue({ deviceIds: new Set(deviceIds), dids: new Set(dids) })
  beforeEach(() => listing([], []))

  test('one this phone lists under AI agents is not repeated on My devices', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone, aiAgent])
    listing(['dev-agent'], [])
    const tree = await show()
    expect(tree.queryByTestId(id(`AgentDevice_${deviceKey(AGENT)}`))).toBeNull()
    // The owner's own devices are all still there.
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(THIS)}`))).toBeTruthy()
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(OLD)}`))).toBeTruthy()
  })

  test('CONTROL: one this phone does not list stays, with its Remove, so it is never shown nowhere', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, aiAgent])
    const tree = await show()
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(AGENT)}`))).toHaveTextContent(/Notes helper/)
    expect(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(AGENT)}`))).toBeTruthy()
    // Two rows are drawn, so the "only this phone" line is not.
    expect(tree.queryByTestId(id('AgentDeviceOnlyThis'))).toBeNull()
  })

  test('a listed AI agent is not another device of yours: with only it beside this phone, "only this phone" shows', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, aiAgent])
    listing(['dev-agent'], [])
    const tree = await show()
    expect(tree.queryByTestId(id(`AgentDevice_${deviceKey(AGENT)}`))).toBeNull()
    expect(tree.getByTestId(id('AgentDeviceOnlyThis'))).toHaveTextContent('Devices.OnlyThisPhone')
  })

  test('one this phone does not list carries the "AI agent" tag beside its name; the owner\'s own devices carry none', async () => {
    // A browser plugin's registered binding (consumerKind `browser`) as the listing gives it: no aiAgent reading.
    const BROWSER = 'did:key:z6MkBrowserKind000000005'
    const browser = device(BROWSER, { deviceId: 'dev-browser', displayName: 'Chrome plugin', platform: 'browser' })
    // `plugin` is on the access list with no binding at all.
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone, aiAgent, plugin, browser])
    const tree = await show()
    const nameLine = tree.getByTestId(id(`AgentDeviceAiAgent_${deviceKey(AGENT)}`))
    expect(nameLine).toHaveTextContent(/Notes helper/)
    expect(within(nameLine).getByTestId(id('AgentTag'))).toHaveTextContent('Rooms.AgentBadge')
    expect(tree.getAllByTestId(id('AgentTag'))).toHaveLength(1)
    for (const did of [THIS, OLD, PLUGIN, BROWSER]) {
      expect(within(tree.getByTestId(id(`AgentDevice_${deviceKey(did)}`))).queryByTestId(id('AgentTag'))).toBeNull()
    }
  })

  test('CONTROL: the same row with no AI agent reading carries no tag', async () => {
    const noKind = device(AGENT, { deviceId: 'dev-agent', displayName: 'Notes helper', limitedAccess: true })
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, noKind])
    const tree = await show()
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(AGENT)}`))).toHaveTextContent(/Notes helper/)
    expect(tree.queryByTestId(id('AgentTag'))).toBeNull()
    expect(tree.queryByTestId(id(`AgentDeviceAiAgent_${deviceKey(AGENT)}`))).toBeNull()
  })

  test('CONTROL: the same row with no AI agent reading stays, though a listed agent has its device', async () => {
    const noKind = device(AGENT, { deviceId: 'dev-agent', displayName: 'Notes helper' })
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, noKind])
    listing(['dev-agent'], [AGENT])
    const tree = await show()
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(AGENT)}`))).toBeTruthy()
  })
})

describe('your devices', () => {
  // IN-200b: a key with a narrower role than admin is listed too, and says so.
  test('a key with limited access is listed, marked as such, and can still be renamed and removed', async () => {
    const limited = device('did:key:z6MkLimitedKey', { source: 'aclOnly', label: 'om4', limitedAccess: true })
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, limited])
    const tree = await show()
    const key = deviceKey('did:key:z6MkLimitedKey')
    expect(tree.getByTestId(id(`AgentDevice_${key}`))).toHaveTextContent(/om4/)
    expect(tree.getByTestId(id(`AgentDeviceAccess_${key}`))).toHaveTextContent('Devices.LimitedAccess')
    expect(tree.getByTestId(id(`AgentDeviceRename_${key}`))).toBeTruthy()
    expect(tree.getByTestId(id(`AgentDeviceRemove_${key}`))).toBeTruthy()
    // An admin key says nothing about access.
    expect(tree.queryByTestId(id(`AgentDeviceAccess_${deviceKey(THIS)}`))).toBeNull()
  })

  test('each device by name, what it is and when it was seen; this phone first, with Rename and no Remove', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([oldPhone, plugin, thisPhone])
    const tree = await show()
    const rows = tree.getAllByTestId(/AgentDevice_/)
    expect(rows[0].props.testID).toBe(id(`AgentDevice_${deviceKey(THIS)}`))
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(THIS)}`))).toHaveTextContent(/Devices\.ThisPhone/)
    expect(tree.queryByTestId(id(`AgentDeviceRemove_${deviceKey(THIS)}`))).toBeNull()
    expect(tree.getByTestId(id('AgentDeviceRename'))).toBeTruthy()
    const old = tree.getByTestId(id(`AgentDevice_${deviceKey(OLD)}`))
    expect(old).toHaveTextContent(/iPhone · added 2 Aug/)
    expect(old).toHaveTextContent(/Devices\.PlatformIos/)
    expect(old).toHaveTextContent(/Devices\.SeenMinutes/)
    expect(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(OLD)}`))).toHaveTextContent('Devices.RemoveThisPhone')
    expect(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(PLUGIN)}`))).toHaveTextContent('Devices.Remove')
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(PLUGIN)}`))).toHaveTextContent(/Devices\.BrowserPlugin/)
    // Never a DID in the main text.
    expect(old).not.toHaveTextContent(new RegExp(OLD))
  })

  test('every admin gets a plain name: its label, the browser plugin, or the kind of key', () => {
    expect(deviceNameKey({ did: OLD, label: 'Keyring — Ada’s iPhone' })).toEqual({ label: 'Keyring — Ada’s iPhone' })
    expect(deviceNameKey({ did: 'did:key:z6Mk1', label: 'browser-plugin onboarding' }).key).toBe(
      'Devices.BrowserPlugin'
    )
    expect(deviceNameKey({ did: 'did:key:z6Mk1' }).key).toBe('Devices.AComputer')
    expect(deviceNameKey({ did: OLD }).key).toBe('Devices.AKeyringPhone')
  })

  test('leaves room at its foot for the tab bar, so its last row scrolls clear of it', async () => {
    const tree = await show()
    expect(
      StyleSheet.flatten(tree.getByTestId(testIdWithKey('AgentDeviceList')).props.contentContainerStyle).paddingBottom
    ).toBeGreaterThanOrEqual(TAB_BAR_CLEARANCE)
  })

  test('Add another device opens the add flow', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone])
    const navigation = useNavigation() as unknown as { navigate: jest.Mock }
    navigation.navigate.mockClear()
    const tree = await show()
    fireEvent.press(tree.getByTestId(id('AgentDeviceAdd')))
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.VtaCreateAgent, { addDevice: true })
  })

  test('only this phone: says a backup keeps the agent safe', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone])
    const tree = await show()
    expect(tree.getByTestId(id('AgentDeviceOnlyThis'))).toHaveTextContent('Devices.OnlyThisPhone')
  })

  test('removing a registered phone wipes and revokes it: it says so, and the phone leaves the list', async () => {
    // The agent serves a wiped device over TSP until it is revoked too (lab O8),
    // so removal is both, and revoking deletes the device's binding.
    const list = jest
      .spyOn(vtaAgent, 'agentDevices')
      .mockResolvedValueOnce([thisPhone, oldPhone])
      .mockResolvedValueOnce([thisPhone])
    const remove = jest.spyOn(vtaAgent, 'removeAgentDevice').mockResolvedValue({ mode: 'wiped' })
    const tree = await show()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(OLD)}`)))
    })
    expect(remove).toHaveBeenCalledWith({}, oldPhone)
    expect(tree.getByTestId(id('AgentDeviceRemoved'))).toHaveTextContent(/Devices\.RemovedWiped/)
    expect(list).toHaveBeenCalledTimes(2)
    expect(tree.queryByTestId(id(`AgentDevice_${deviceKey(OLD)}`))).toBeNull()
  })

  test('removing something never registered revokes it, and it goes', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValueOnce([thisPhone, plugin]).mockResolvedValueOnce([thisPhone])
    jest.spyOn(vtaAgent, 'removeAgentDevice').mockResolvedValue({ mode: 'revoked' })
    const tree = await show()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(PLUGIN)}`)))
    })
    expect(tree.getByTestId(id('AgentDeviceRemoved'))).toHaveTextContent(/^Devices\.Removed$/)
    expect(tree.queryByTestId(id(`AgentDevice_${deviceKey(PLUGIN)}`))).toBeNull()
  })

  test('a refused removal is said in words, and the device stays listed', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone])
    jest.spyOn(vtaAgent, 'removeAgentDevice').mockRejectedValue(new DeviceActionRefused('stepUpRequired'))
    const tree = await show()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(OLD)}`)))
    })
    expect(tree.getByTestId(id('AgentDeviceError'))).toHaveTextContent('CreateAgent.Device.stepUpRequired')
    expect(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(OLD)}`))).toBeTruthy()
  })

  test('cancelling Face ID on Remove says nothing', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone])
    jest
      .spyOn(vtaAgent, 'removeAgentDevice')
      .mockRejectedValue(Object.assign(new Error('not confirmed'), { name: 'OwnerNotConfirmed', reason: 'cancelled' }))
    const tree = await show()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(OLD)}`)))
    })
    expect(tree.queryByTestId(id('AgentDeviceError'))).toBeNull()
  })

  test('Rename opens the name prompt with the current name, saves it, and reads the list again', async () => {
    const list = jest
      .spyOn(vtaAgent, 'agentDevices')
      .mockResolvedValueOnce([thisPhone])
      .mockResolvedValueOnce([{ ...thisPhone, displayName: 'Sam’s phone' }])
    const rename = jest.spyOn(vtaAgent, 'renameThisDevice').mockResolvedValue(undefined)
    const tree = await show()
    fireEvent.press(tree.getByTestId(id('AgentDeviceRename')))
    expect(tree.getByTestId(id('DeviceNameInput')).props.value).toBe('iPhone · added 28 Sep')
    fireEvent.changeText(tree.getByTestId(id('DeviceNameInput')), 'Sam’s phone')
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('DeviceNameSave')))
    })
    expect(rename).toHaveBeenCalledWith({}, 'Sam’s phone')
    expect(list).toHaveBeenCalledTimes(2)
    expect(tree.queryByTestId(id('DeviceNameInput'))).toBeNull()
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(THIS)}`))).toHaveTextContent(/Sam’s phone/)
  })

  // IN-124: an agent that doesn't answer is said plainly, with Try again, rather than a spinner for ever.
  test("an agent that doesn't answer in time: said so, and Try again reads the list again", async () => {
    const list = jest
      .spyOn(vtaAgent, 'agentDevices')
      .mockRejectedValueOnce(new DeviceActionRefused('noAnswer'))
      .mockResolvedValueOnce([thisPhone])
    const tree = await show()
    expect(tree.getByTestId(id('AgentDeviceError'))).toHaveTextContent('Devices.ListNoAnswer')
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('AgentDeviceListTryAgain')))
    })
    expect(list).toHaveBeenCalledTimes(2)
    expect(tree.queryByTestId(id('AgentDeviceError'))).toBeNull()
    expect(tree.queryByTestId(id('AgentDeviceListTryAgain'))).toBeNull()
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(THIS)}`))).toBeTruthy()
  })

  // IN-123: a computer, a CLI or a plugin is named from here (its access-list
  // label); a phone that names itself is renamed on that phone.
  test('another device that does not name itself has Rename beside Remove, and saves through the agent', async () => {
    const list = jest
      .spyOn(vtaAgent, 'agentDevices')
      .mockResolvedValueOnce([thisPhone, oldPhone, plugin])
      .mockResolvedValueOnce([thisPhone, oldPhone, { ...plugin, label: 'Work laptop (pnm)' }])
    const renameOther = jest.spyOn(vtaAgent, 'renameAgentDevice').mockResolvedValue(undefined)
    const renameMine = jest.spyOn(vtaAgent, 'renameThisDevice').mockResolvedValue(undefined)
    const tree = await show()
    expect(tree.queryByTestId(id(`AgentDeviceRename_${deviceKey(OLD)}`))).toBeNull()
    expect(tree.getByTestId(id(`AgentDeviceRemove_${deviceKey(PLUGIN)}`))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id(`AgentDeviceRename_${deviceKey(PLUGIN)}`)))
    expect(tree.getByTestId(id('DeviceNameInput')).props.value).toBe('Devices.BrowserPlugin')
    fireEvent.changeText(tree.getByTestId(id('DeviceNameInput')), 'Work laptop (pnm)')
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('DeviceNameSave')))
    })
    expect(renameOther).toHaveBeenCalledWith({}, PLUGIN, 'Work laptop (pnm)')
    expect(renameMine).not.toHaveBeenCalled()
    expect(list).toHaveBeenCalledTimes(2)
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(PLUGIN)}`))).toHaveTextContent(/Work laptop \(pnm\)/)
  })

  // At the 226 gate the prompt closed as soon as the agent took the name, and
  // for about 2 s the list still showed the old one until it was read again.
  test('keeps the name prompt busy until the list read back from the agent shows the new name', async () => {
    let answer!: (devices: AgentDevice[]) => void
    jest
      .spyOn(vtaAgent, 'agentDevices')
      .mockResolvedValueOnce([thisPhone])
      .mockImplementationOnce(() => new Promise<AgentDevice[]>((resolve) => (answer = resolve)))
    jest.spyOn(vtaAgent, 'renameThisDevice').mockResolvedValue(undefined)
    const tree = await show()
    fireEvent.press(tree.getByTestId(id('AgentDeviceRename')))
    fireEvent.changeText(tree.getByTestId(id('DeviceNameInput')), 'Sam’s phone')
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('DeviceNameSave')))
    })
    // The agent has the name; the list has not been read back yet.
    expect(tree.getByTestId(id('DeviceNameInput'))).toBeTruthy()
    expect(tree.getByTestId(id('DeviceNameSave'))).toBeDisabled()
    await act(async () => answer([{ ...thisPhone, displayName: 'Sam’s phone' }]))
    expect(tree.queryByTestId(id('DeviceNameInput'))).toBeNull()
    expect(tree.getByTestId(id(`AgentDevice_${deviceKey(THIS)}`))).toHaveTextContent(/Sam’s phone/)
  })

  test('a list the agent refuses is said in words', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockRejectedValue(new DeviceActionRefused('notPermitted'))
    const tree = await show()
    expect(tree.getByTestId(id('AgentDeviceError'))).toHaveTextContent('CreateAgent.Device.notPermitted')
  })

  test('a lost phone: remove it, then change the keys, offered when the agent can do it safely', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone])
    jest.spyOn(vtaAgent, 'canRotatePersonaKeys').mockResolvedValue('yes')
    const rotate = jest
      .spyOn(vtaAgent, 'rotateAllPersonaKeys')
      .mockResolvedValue({ rotated: ['did:webvh:a'], unpublished: [], failed: [] })
    const tree = await show()
    expect(tree.getByTestId(id('LostPhone'))).toHaveTextContent(/AgentKeys\.LostStep2/)
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('LostPhoneRotate')))
    })
    expect(rotate).toHaveBeenCalledWith({})
    expect(tree.getByTestId(id('LostPhoneState'))).toHaveTextContent('AgentKeys.Rotated')
  })

  test('identities whose keys could not be changed are said, and the button stays to try again', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone])
    jest.spyOn(vtaAgent, 'canRotatePersonaKeys').mockResolvedValue('yes')
    jest.spyOn(vtaAgent, 'rotateAllPersonaKeys').mockResolvedValue({
      rotated: ['did:webvh:a'],
      unpublished: [],
      failed: [{ did: 'did:webvh:b', reason: 'noAnswer' }],
    })
    const tree = await show()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('LostPhoneRotate')))
    })
    expect(tree.getByTestId(id('LostPhoneState'))).toHaveTextContent('AgentKeys.RotatePartial')
    expect(tree.getByTestId(id('LostPhoneRotate'))).toBeTruthy()
  })

  test('keys changed but not yet served are said to take a few minutes, and are never changed a second time', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone])
    jest.spyOn(vtaAgent, 'canRotatePersonaKeys').mockResolvedValue('yes')
    jest
      .spyOn(vtaAgent, 'rotateAllPersonaKeys')
      .mockResolvedValue({ rotated: [], unpublished: ['did:webvh:a'], failed: [] })
    const tree = await show()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('LostPhoneRotate')))
    })
    // The DID host serves the new keys a few minutes later (it caches); another
    // press would change them again, so there is no button to press.
    expect(tree.getByTestId(id('LostPhoneState'))).toHaveTextContent('AgentKeys.RotateUnpublished')
    expect(tree.getByTestId(id('LostPhoneState'))).not.toHaveTextContent('AgentKeys.Rotated')
    expect(tree.queryByTestId(id('LostPhoneRotate'))).toBeNull()
  })

  test('an agent too old for a safe change: words, no button', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone, oldPhone])
    jest.spyOn(vtaAgent, 'canRotatePersonaKeys').mockResolvedValue('agentTooOld')
    const tree = await show()
    expect(tree.queryByTestId(id('LostPhoneRotate'))).toBeNull()
    expect(tree.getByTestId(id('LostPhoneState'))).toHaveTextContent('AgentKeys.RotateTooOld')
  })

  test('the lost-phone card stays once the lost one is gone from the list', async () => {
    jest.spyOn(vtaAgent, 'agentDevices').mockResolvedValue([thisPhone])
    jest.spyOn(vtaAgent, 'canRotatePersonaKeys').mockResolvedValue('yes')
    const tree = await show()
    expect(tree.getByTestId(id('LostPhoneRotate'))).toBeTruthy()
  })
})
