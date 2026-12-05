/**
 * The base connect's Approve, in the app's own English words (a real i18next, its default escaping on): an agent
 * called "Tutor" with the memory of its own made at this pairing reads "the memories Tutor's memory", never
 * "Tutor&#39;s memory". A recording of 12-05 showed the &#39;: the agent's name has no apostrophe, so the label was
 * right, and it was the Approve line's own call that escaped the joined names (fixed in ApproveView). A memory name
 * already stored on the VTA with the escaping in it ("Tutor&#39;s memory") is read back as typed too (memoryName.ts).
 */
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { render } from '@testing-library/react-native'
import i18next from 'i18next'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import { pickerMemories } from '../../../modules/connected-agents/memories'
import type { PickerMemory } from '../../../modules/connected-agents/types'
import { type MyAgentStackParams, Screens } from '../../../types/navigators'
import ConnectAgentScreen from '../ConnectAgentScreen'

const i18n = i18next.createInstance()
const mockT = (key: string, options?: Record<string, unknown>) => String(i18n.t(key, options))
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: mockT, i18n: { language: 'en', t: mockT } }),
}))
jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../../../components/misc/ScanCamera', () => ({ __esModule: true, default: () => null }))
jest.mock('react-native-permissions', () => ({
  PERMISSIONS: { IOS: { CAMERA: 'camera' }, ANDROID: { CAMERA: 'camera' } },
  RESULTS: { GRANTED: 'granted' },
  request: jest.fn(async () => 'denied'),
}))
jest.mock('../../../modules/trust-tasks/module/ownerConfirm', () => ({
  confirmOwner: jest.fn(async () => ({ ok: false, reason: 'cancelled' })),
  ownerLockKind: jest.fn(async () => 'faceId'),
}))
jest.mock('../../../modules/connected-agents/usePersonaNames', () => ({
  usePersonaNames: () => ({
    ready: true,
    failed: false,
    displaysOf: () => [],
    displayOf: () => undefined,
    vtaOf: () => undefined,
    refresh: () => undefined,
  }),
}))
jest.mock('../../../modules/connected-agents/chat/useAgentChat', () => ({
  ...jest.requireActual('../../../modules/connected-agents/chat/useAgentChat'),
  useAgentChatService: () => undefined,
}))

// The pairing at Approve, and the memories as the picker's listing reads them from the VTA: set by each test.
const mockState: { pairing: object; memories: PickerMemory[] } = { pairing: {}, memories: [] }
jest.mock('../../../modules/connected-agents/ConnectedAgentsProvider', () => ({
  ...jest.requireActual('../../../modules/connected-agents/ConnectedAgentsProvider'),
  useAgentPairing: () => ({
    state: mockState.pairing,
    start: async () => mockState.pairing,
    scan: async () => mockState.pairing,
    enterNumber: async () => ({ sent: true }),
    approve: async () => mockState.pairing,
    cancel: async () => mockState.pairing,
  }),
  useConnectGuard: () => 'ok',
  useKeepConnectedOffered: () => false,
  useMemories: () => ({
    memories: mockState.memories,
    loading: false,
    failed: false,
    refresh: async () => undefined,
    create: async () => ({ ok: false, code: 'failed' }),
  }),
  usePersonaList: () => ({ personas: [], loading: false, failed: false, refresh: async () => undefined }),
  useConnectedAgentsServices: () => ({ listConnections: async () => [], clock: () => Date.now() }),
}))

beforeAll(async () => {
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } } })
})

const OWN = 'keyring-agent-aaaaaaaaaa'
const STORED = 'keyring-memory-bbbbbbbbbb'
const approving = (memoryContexts: string[]) => ({
  phase: 'awaitingApproval',
  choice: { name: 'Tutor', ownerPersonaDid: 'did:web:brook', agentContext: OWN, memoryContexts, purposes: [] },
  link: { kind: 'fallback', agentDid: 'did:key:t', requestId: 'req-1', exp: 0 },
  vtaDid: 'did:web:vta',
  requestId: 'req-1',
  deadline: Date.now() + 60_000,
})
const Stack = createStackNavigator<MyAgentStackParams>()
const show = () =>
  render(
    <BasicAppContext>
      <NavigationContainer>
        <Stack.Navigator>
          <Stack.Screen name={Screens.ConnectAgent} component={ConnectAgentScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    </BasicAppContext>
  )

describe("Approve names the agent's memories as the person reads them", () => {
  it('an agent called "Tutor" with its own memory: "the memories Tutor\'s memory", never &#39;', () => {
    mockState.pairing = approving([OWN])
    mockState.memories = []
    const view = show()
    expect(view.getByText('Connect "Tutor"?')).toBeTruthy()
    expect(
      view.getByText("It will be able to read and change the memories Tutor's memory, and no others.")
    ).toBeTruthy()
    expect(view.queryByText(/&#39;/)).toBeNull()
    // CONTROL: the same words with i18next's default escaping are the ones the recording showed.
    expect(i18n.t('ConnectedAgents.ApproveMemories', { names: "Tutor's memory" })).toBe(
      'It will be able to read and change the memories Tutor&#39;s memory, and no others.'
    )
  })

  it('and a memory already stored on the VTA as "Tutor&#39;s memory" reads as typed beside it', async () => {
    mockState.pairing = approving([OWN, STORED])
    mockState.memories = await pickerMemories({
      listContexts: async () => [{ id: STORED, name: 'Tutor&#39;s memory' }],
    })
    const view = show()
    expect(
      view.getByText("It will be able to read and change the memories Tutor's memory, Tutor's memory, and no others.")
    ).toBeTruthy()
    expect(view.queryByText(/&#39;|&amp;/)).toBeNull()
  })
})
