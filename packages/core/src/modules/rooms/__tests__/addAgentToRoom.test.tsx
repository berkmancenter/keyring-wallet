/**
 * Step 7.13's views (docs/plans/agent-connect-plan.md §3.6, §3.8, §3.10; canvas frames 34 to 37): room info's "Agents
 * in this room", the agent picker, the add sheet with what an add came to, and "What it remembers".
 *
 * Built views-first (backlog 3, Section B, Part T1, on Keyring's interim of 11-28): fb's `useRoomAgents` and
 * `useAddAgentToRoom` have not merged, so every state here is drawn from fixtures typed with the seam's own types
 * (`RoomAgents`, `AddRoomOutcome`), with no hook, fake or container. The add flow's own steps (the picker skipped for
 * one agent, "What it remembers" after `'added'`) come with that container, and are tested there.
 *
 * The test translation answers the key (`__mocks__/react-i18next.ts`), so the views are checked by key and testID.
 * Where a name sits inside a key's parameters, `withParams()` swaps in a translation that also prints them.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import React from 'react'
import type * as reactI18next from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { confirmOwner } from '../../trust-tasks/module/ownerConfirm'
import {
  INBOX_TRIAGE,
  NOTES_HELPER,
  PERSONA,
  ROOM_AGENTS,
  section,
  STUDY_BUDDY,
} from '../../connected-agents/__tests__/fixtures/screenStatesRooms'
import WhatItRemembersSheet from '../../connected-agents/screens/WhatItRemembersSheet'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { RoomsService } from '../types'
import AgentPickerSheet from '../components/AgentPickerSheet'
import AgentRoomSection, { agentRoomSection, RoomAgents } from '../components/AgentRoomSection'
import AgentRoomSheet, { AddRoomOutcome } from '../components/AgentRoomSheet'

let mockService: RoomsService | undefined
let mockParams: Record<string, string> | undefined
// fb's room hooks, mocked for the container (AddAgentFlow, RoomInfoAgents): each test sets what they answer, and
// counts their calls, so the switches-off control can see that none ran.
let mockRoomAgents: RoomAgents & { refresh: () => Promise<void> }
const mockUseRoomAgents = jest.fn()
const mockAdd = jest.fn()
jest.mock('../../connected-agents/rooms/hooks', () => ({
  ...jest.requireActual('../../connected-agents/rooms/hooks'),
  useRoomAgents: (roomId: string) => {
    mockUseRoomAgents(roomId)
    return mockRoomAgents
  },
  useAddAgentToRoom: () => ({ add: mockAdd }),
}))
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
// Each persona as the person sees it (283.9, `usePersonaNames`), as a fake: Ada's work identity by name and community.
jest.mock('../../connected-agents/usePersonaNames', () => {
  const display = (did: string) => (did === 'did:web:ada-at-work' ? { did, name: 'Ada', community: 'Work' } : undefined)
  const names = {
    ready: true,
    failed: false,
    displayOf: display,
    displaysOf: (dids: string[]) => dids.map(display).filter(Boolean),
    vtaOf: () => undefined,
  }
  return { usePersonaNames: () => names }
})
// The phone's own check, which the add flow hands to the hook as the owner's confirmation.
jest.mock('../../trust-tasks/module/ownerConfirm', () => ({ confirmOwner: jest.fn(async () => ({ ok: true })) }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: mockParams }),
}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

/** A translation that prints a key's parameters after it, so a name passed as a parameter can be seen. */
const withParams = () => {
  const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key)
  // The module object itself (jest maps it to __mocks__/react-i18next.ts), so the views' own import sees the spy.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const i18nModule = require('react-i18next') as typeof reactI18next
  return jest
    .spyOn(i18nModule, 'useTranslation')
    .mockReturnValue({ t, i18n: { language: 'en' } } as unknown as ReturnType<typeof reactI18next.useTranslation>)
}

/** Every "Section.Key" text in the tree, in the order drawn (which is the accessibility order: nothing reorders it). */
const keysInOrder = (node: unknown, out: string[] = []): string[] => {
  if (node == null) return out
  if (typeof node === 'string') {
    if (/^[A-Z]\w*\.[A-Z]\w*$/.test(node)) out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    node.forEach((child) => keysInOrder(child, out))
    return out
  }
  keysInOrder((node as { children?: unknown }).children, out)
  return out
}
const texts = (tree: ReturnType<typeof show>) => keysInOrder(tree.toJSON())

beforeEach(() => {
  mockRoomAgents = { ...ROOM_AGENTS, refresh: jest.fn(async () => undefined) }
  mockUseRoomAgents.mockClear()
  mockAdd.mockReset()
})

afterEach(() => {
  jest.restoreAllMocks()
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

type SectionProps = React.ComponentProps<typeof AgentRoomSection>
const drawSection = (over: Partial<SectionProps> = {}) => {
  const props: SectionProps = {
    agents: [NOTES_HELPER],
    persona: PERSONA,
    canAdd: true,
    setting: 'yes',
    tier: 'open',
    onOpenAgent: jest.fn(),
    onAdd: jest.fn(),
    ...over,
  }
  return { props, tree: show(<AgentRoomSection {...props} />) }
}

type SheetProps = React.ComponentProps<typeof AgentRoomSheet>
const drawSheet = (over: Partial<SheetProps> = {}) => {
  const props: SheetProps = {
    name: INBOX_TRIAGE.name,
    persona: PERSONA,
    widensContext: INBOX_TRIAGE.widens?.context,
    onAdd: jest.fn(),
    onClose: jest.fn(),
    onSeeDetails: jest.fn(),
    ...over,
  }
  return { props, tree: show(<AgentRoomSheet {...props} />) }
}

describe('with the switches off', () => {
  // Every file under src, outside the tests, that imports one of these views. Until the container lands there is none.
  const VIEWS =
    /(?:from|require\(|import\()\s*['"][^'"]*\/(AgentRoomSection|AgentPickerSheet|AgentRoomSheet|WhatItRemembersSheet)['"]/g
  const importers = () => {
    const src = path.resolve(__dirname, '../../..')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name)
        if (statSync(full).isDirectory()) {
          if (name !== '__tests__') walk(full)
        } else if (/\.tsx?$/.test(name)) files.push(full)
      }
    }
    walk(src)
    return files.flatMap((file) =>
      [...withoutTypeImports(readFileSync(file, 'utf8')).matchAll(VIEWS)].map(
        (m) => `${path.relative(src, file)} -> ${m[1]}`
      )
    )
  }
  // A type-only import is erased from the build, so it reaches no view: later parts import the seam's types from these
  // files (backlog 3, Section B, "The result types, exactly"; Part T2's ComposerMoreSheet takes the setting and tier).
  const TYPE_IMPORT = /^import\s+type\s[^'"]*?\sfrom\s*['"][^'"]*['"]/gm
  const withoutTypeImports = (source: string) => source.replace(TYPE_IMPORT, '')

  test("room info is as on the tip: no agents section, and the hook's switches-off answer draws nothing", async () => {
    // The hook's answer with either switch off is `offered: false` (the seam), whatever else it holds.
    const off: RoomAgents = { ...ROOM_AGENTS, offered: false }
    // control: draw the section unconditionally (drop the `offered` check in agentRoomSection), and this fails.
    expect(agentRoomSection(off)).toBeNull()
    expect(show(section(off)).queryByTestId(id('AgentRoomSection'))).toBeNull()

    mockService = createSampleRoomsService()
    mockParams = { roomId: 'did:webvh:sample:planning' }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RoomInfo = require('../screens/RoomInfo').default as React.FC
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const flow = require('../components/AddAgentFlow') as typeof import('../components/AddAgentFlow')
    // The hooks answer a full section here, so only RoomInfo's own gate can keep it away.
    for (const [connect, rooms] of [
      [false, false],
      [true, false],
      [false, true],
    ] as const) {
      setAgentConnectEnabled(connect)
      setAgentRoomsEnabled(rooms)
      mockUseRoomAgents.mockClear()
      // control: drop the isAgentRoomsEnabled() check before RoomInfoAgents in RoomInfo, and this fails.
      const tree = show(<RoomInfo />)
      await waitFor(() => tree.getByTestId(id('RoomTitle')))
      expect(tree.queryByTestId(id('AgentRoomSection'))).toBeNull()
      expect(tree.queryByTestId(id('AgentRoomAdd'))).toBeNull()
      expect(mockUseRoomAgents).not.toHaveBeenCalled()
      // The tip's tree: the same screen with the one new mount drawing nothing. Byte for byte the same.
      const drawn = JSON.stringify(tree.toJSON())
      tree.unmount()
      const spy = jest.spyOn(flow, 'RoomInfoAgents').mockImplementation(() => null)
      const tip = show(<RoomInfo />)
      await waitFor(() => tip.getByTestId(id('RoomTitle')))
      expect(drawn).toBe(JSON.stringify(tip.toJSON()))
      tip.unmount()
      spy.mockRestore()
    }
  })

  test('the views are reached only through the add flow, which RoomInfo and Room mount behind the switch', () => {
    expect(importers()).toEqual([
      'modules/rooms/components/AddAgentFlow.tsx -> WhatItRemembersSheet',
      'modules/rooms/components/AddAgentFlow.tsx -> AgentPickerSheet',
      'modules/rooms/components/AddAgentFlow.tsx -> AgentRoomSection',
      'modules/rooms/components/AddAgentFlow.tsx -> AgentRoomSheet',
    ])
    // Control: the pattern finds an import of a view, and not a name that only starts the same.
    const sample = `import X from '../components/AgentRoomSheet'\nimport Y from '../components/AgentRoomSheetOld'`
    expect([...sample.matchAll(VIEWS)].map((m) => m[1])).toEqual(['AgentRoomSheet'])
    // Control: a type-only import is not counted, and an import of a value beside it still is.
    const types = `import type { RoomAgentsTier } from './AgentRoomSection'\nimport X, { y } from './AgentRoomSection'`
    expect([...withoutTypeImports(types).matchAll(VIEWS)].map((m) => m[1])).toEqual(['AgentRoomSection'])
    // Control: "import type" in a comment does not take the real import on the next line with it.
    const comment = `// we import type names here\nimport X from './AgentRoomSheet'`
    expect([...withoutTypeImports(comment).matchAll(VIEWS)].map((m) => m[1])).toEqual(['AgentRoomSheet'])
  })
})

describe('room info, wired to the room hooks (both switches on)', () => {
  const ROOM = 'did:webvh:sample:planning'
  const navigate = () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@react-navigation/native') as { useNavigation: () => { navigate: jest.Mock } }).useNavigation().navigate
  const openRoomInfo = async (room: Partial<RoomAgents> = {}) => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    mockRoomAgents = { ...mockRoomAgents, ...room }
    mockService = createSampleRoomsService()
    mockParams = { roomId: ROOM }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RoomInfo = require('../screens/RoomInfo').default as React.FC
    const tree = show(<RoomInfo />)
    await waitFor(() => tree.getByTestId(id('AgentRoomSection')))
    return tree
  }
  const pressAdd = (tree: ReturnType<typeof show>) => fireEvent.press(tree.getByTestId(id('AgentRoomAdd')))

  beforeEach(() => navigate().mockClear())

  // 283.7: his agents all belong to another persona, so the section was absent and nothing said why.
  // 283.9 (eb): the room's persona is named for the person from its DID, never by its label; one the phone cannot name
  // is left unnamed, so the line that needs its name waits.
  test('a persona the phone cannot name is never shown by its label: the line that names it is not drawn', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    mockRoomAgents = {
      ...mockRoomAgents,
      inRoom: [],
      addable: [],
      persona: 'keyring-mw11qbbt',
      personaDid: 'did:web:not-named',
      elsewhere: { personaNames: ['Ada at home'], agents: 2 },
      canPost: true,
    }
    mockService = createSampleRoomsService()
    mockParams = { roomId: ROOM }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RoomInfo = require('../screens/RoomInfo').default as React.FC
    const tree = show(<RoomInfo />)
    await waitFor(() => expect(mockUseRoomAgents).toHaveBeenCalled())
    await act(async () => undefined)
    // By its label, the line would be drawn; unnamed, it is not. CONTROL: the next test, whose persona is named, draws it.
    expect(tree.queryByTestId(id('AgentsElsewhere'))).toBeNull()
    expect(tree.queryByTestId(id('AgentRoomSection'))).toBeNull()
  })

  test('agents only of another persona: the section says why, with "Connect an agent for <persona>"', async () => {
    const tree = await openRoomInfo({
      inRoom: [],
      addable: [],
      personaDid: 'did:web:ada-at-work',
      elsewhere: { personaNames: ['Ada at home'], agents: 2 },
      canPost: true,
    })
    expect(tree.getByTestId(id('AgentsElsewhere'))).toBeTruthy()
    expect(tree.getByText('Rooms.AgentsBelongToElsewhere')).toBeTruthy()
    expect(tree.queryByTestId(id('AgentRoomAdd'))).toBeNull()
    // The every-room note is about agents here; there are none.
    expect(tree.queryByTestId(id('AgentRoomNote'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('AgentsElsewhereConnect')))
    expect(navigate()).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: { screen: Screens.ConnectAgent, params: { actingAs: 'did:web:ada-at-work' }, initial: false },
    })
  })

  test('draws the section from useRoomAgents for this room, under the parts', async () => {
    const tree = await openRoomInfo()
    expect(mockUseRoomAgents).toHaveBeenCalledWith(ROOM)
    expect(tree.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1)
    // Under the parts card, before "You in this room".
    const order = texts(tree)
    expect(order.indexOf('Rooms.Members')).toBeLessThan(order.indexOf('ConnectedAgents.AgentsInThisRoom'))
    expect(order.indexOf('ConnectedAgents.AgentsInThisRoom')).toBeLessThan(order.indexOf('Rooms.YouHere'))
  })

  // 283.14 (Alberto looked for "remove my agent from this room"): an add is persona-wide, so there is no per-room
  // remove; each agent's row says how it leaves (revoke) and why only that way.
  // control: dropping the line from AgentRoomSection's row fails this.
  test('each agent in the room says it leaves only by being revoked, and why', async () => {
    const tree = await openRoomInfo()
    const rows = tree.getAllByTestId(id('AgentRoomRow'))
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row).toHaveTextContent(/Rooms\.AgentLeaveNotPerRoom/)
  })

  test("the section is absent when the hook says not offered, or no agent is in or addable: today's room info", async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    mockService = createSampleRoomsService()
    mockParams = { roomId: ROOM }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RoomInfo = require('../screens/RoomInfo').default as React.FC
    for (const room of [{ offered: false }, { inRoom: [], addable: [] }]) {
      mockRoomAgents = { ...ROOM_AGENTS, ...room, refresh: jest.fn() }
      const tree = show(<RoomInfo />)
      await waitFor(() => tree.getByTestId(id('RoomTitle')))
      expect(tree.queryByTestId(id('AgentRoomSection'))).toBeNull()
      tree.unmount()
    }
  })

  test.each([
    ['yes', 1],
    ['no', 0],
    ['notStated', 0],
  ] as const)(
    'setting %s: only yes lets "Add an agent" start the flow, from this screen (PLAN:1361)',
    async (setting, n) => {
      const tree = await openRoomInfo({ setting })
      pressAdd(tree)
      expect(tree.queryAllByTestId(id('AgentRoomSheet'))).toHaveLength(n)
    }
  )

  test('an attributed room: "Add an agent" is off with AgentsNotInAttributed even on yes, and pressing it starts nothing', async () => {
    const tree = await openRoomInfo({ tier: 'attributed', setting: 'yes' })
    expect(tree.getByTestId(id('AgentRoomSetting')).props.children).toBe('ConnectedAgents.AgentsNotInAttributed')
    expect(tree.queryByTestId(id('AgentRoomNote'))).toBeNull()
    pressAdd(tree)
    expect(tree.queryByTestId(id('AgentRoomSheet'))).toBeNull()
    expect(tree.queryByTestId(id('AgentPickerSheet'))).toBeNull()
    expect(mockAdd).not.toHaveBeenCalled()
  })

  test('one addable agent skips the picker; two show it, and a pick opens the add sheet for that agent', async () => {
    const spy = withParams()
    const one = await openRoomInfo({ addable: [INBOX_TRIAGE] })
    pressAdd(one)
    expect(one.queryByTestId(id('AgentPickerSheet'))).toBeNull()
    expect(one.getByText(/ConnectedAgents.AddToRoomTitle .*Inbox triage/)).toBeTruthy()
    one.unmount()

    const two = await openRoomInfo({ addable: [INBOX_TRIAGE, STUDY_BUDDY] })
    pressAdd(two)
    expect(two.getAllByTestId(id('AgentPickerRow'))).toHaveLength(2)
    expect(two.queryByTestId(id('AgentRoomSheet'))).toBeNull()
    fireEvent.press(two.getAllByTestId(id('AgentPickerRow'))[1])
    expect(two.queryByTestId(id('AgentPickerSheet'))).toBeNull()
    expect(two.getByText(/ConnectedAgents.AddToRoomTitle .*Study buddy/)).toBeTruthy()
    // Study buddy is already in another room of the persona: no widening, so the "already" body.
    expect(two.queryByTestId(id('AgentRoomSheetMemory'))).toBeNull()
    expect(two.getByText(/ConnectedAgents.AddToRoomBodyAlready/)).toBeTruthy()
    spy.mockRestore()
  })

  test("fb's 'offerRefused' (the room is recorded; no words of its own yet) is drawn as added, never as a refusal", async () => {
    mockAdd.mockResolvedValue('offerRefused')
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
    pressAdd(tree)
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    await waitFor(() => tree.getByTestId(id('WhatItRemembersDone')))
    expect(tree.queryByTestId(id('AgentRoomSheetOutcome'))).toBeNull()
  })

  test('the flow offers only what the hook gives as addable (fb leaves an expired agent out of it)', async () => {
    // An expired agent in the room is never offered: only `addable` reaches the flow.
    const expired = { ...STUDY_BUDDY, agentId: 'agent-expired', name: 'Expired', owner: PERSONA }
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY], inRoom: [NOTES_HELPER, expired] })
    pressAdd(tree)
    expect(tree.queryByTestId(id('AgentPickerSheet'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith(STUDY_BUDDY.agentId, expect.any(Function)))
  })

  test("'added' shows What it remembers on that agent, with its names and the persona", async () => {
    const spy = withParams()
    mockAdd.mockResolvedValue('added')
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
    pressAdd(tree)
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    await waitFor(() => tree.getByTestId(id('WhatItRemembersDone')))
    expect(tree.queryByTestId(id('AgentRoomSheet'))).toBeNull()
    expect(
      tree.getByText(
        'ConnectedAgents.WhatItRemembersBody {"name":"Study buddy","names":"Education","interpolation":{"escapeValue":false}}'
      )
    ).toBeTruthy()
    expect(tree.getByText(`ConnectedAgents.CanUseEveryRoomAs {"persona":"${PERSONA}"}`)).toBeTruthy()
    // Study buddy widened nothing and the room has not listed it yet: no context to name, so no line about one.
    expect(tree.queryByTestId(id('WhatItRemembersRoomAccess'))).toBeNull()
    expect(mockRoomAgents.refresh).toHaveBeenCalled()
    // "Connect another agent" goes to R1's ConnectAgent, in the My Agent stack.
    fireEvent.press(tree.getByTestId(id('WhatItRemembersConnectAnother')))
    expect(navigate()).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: { screen: Screens.ConnectAgent, params: undefined, initial: false },
    })
    expect(tree.queryByTestId(id('WhatItRemembersDone'))).toBeNull()
    spy.mockRestore()
  })

  test.each([
    ['refused', 'ConnectedAgents.AddRoomRefused'],
    ['unreachable', 'ConnectedAgents.AddRoomUnreachable'],
    ['notAddable', 'ConnectedAgents.AddRoomNotAddable'],
    ['accessChanged', 'ConnectedAgents.MemoryAccessChanged'],
    ['settingNo', 'ConnectedAgents.CommunityNo'],
    ['settingNotStated', 'ConnectedAgents.CommunityNotStated'],
  ] as const)('%s shows its own line, then only "Done": no "Add to room" and no "Try again"', async (outcome, line) => {
    mockAdd.mockResolvedValue(outcome)
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
    pressAdd(tree)
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    await waitFor(() => tree.getByTestId(id('AgentRoomSheetOutcome')))
    expect(tree.getByTestId(id('AgentRoomSheetOutcome')).props.children).toBe(line)
    expect(tree.queryByTestId(id('AgentRoomSheetAdd'))).toBeNull()
    expect(texts(tree).filter((k) => /TryAgain/.test(k))).toEqual([])
    expect(tree.queryByTestId(id('WhatItRemembersDone'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetDone')))
    expect(tree.queryByTestId(id('AgentRoomSheet'))).toBeNull()
    // Starting again from the row is a new flow, with "Add to room" back.
    pressAdd(tree)
    expect(tree.getByTestId(id('AgentRoomSheetAdd'))).toBeTruthy()
  })

  test('a throwing add is drawn as unreachable, never as nothing', async () => {
    mockAdd.mockRejectedValue(new Error('store'))
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
    pressAdd(tree)
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    await waitFor(() => tree.getByTestId(id('AgentRoomSheetOutcome')))
    expect(tree.getByTestId(id('AgentRoomSheetOutcome')).props.children).toBe('ConnectedAgents.AddRoomUnreachable')
  })

  test("'accessChanged' (a repair; its caller is useAgentActions().restore, from AgentDetails' Restore): See details opens AgentDetails", async () => {
    mockAdd.mockResolvedValue('accessChanged')
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
    pressAdd(tree)
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    await waitFor(() => tree.getByTestId(id('AgentRoomSheetSeeDetails')))
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetSeeDetails')))
    expect(navigate()).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: {
        screen: Screens.AgentDetails,
        params: { agentId: STUDY_BUDDY.agentId, name: STUDY_BUDDY.name },
        initial: false,
      },
    })
    expect(tree.queryByTestId(id('AgentRoomSheet'))).toBeNull()
  })

  test('a double press calls add once', async () => {
    let answer: (o: string) => void = () => undefined
    mockAdd.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
    pressAdd(tree)
    const add = tree.getByTestId(id('AgentRoomSheetAdd'))
    act(() => {
      fireEvent.press(add)
      fireEvent.press(add)
    })
    expect(mockAdd).toHaveBeenCalledTimes(1)
    await act(async () => answer('added'))
    expect(mockAdd).toHaveBeenCalledTimes(1)
  })

  // The owner's confirmation on the phone (the hook asks it first; `useAddAgentToRoom`). The flow gives it the
  // phone's own check with the sheet's title, and a confirmation not given leaves the sheet as it was.
  describe("the owner's confirmation", () => {
    beforeEach(() => (confirmOwner as jest.Mock).mockReset().mockResolvedValue({ ok: true }))

    test("the add is given a confirmation that asks the phone, with the sheet's own title and the agent's name", async () => {
      const spy = withParams()
      mockAdd.mockResolvedValue('added')
      const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
      pressAdd(tree)
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
      await waitFor(() => expect(mockAdd).toHaveBeenCalledTimes(1))
      // The press alone asked nothing of the phone: the hook is what runs the confirmation.
      expect(confirmOwner).not.toHaveBeenCalled()
      const confirm = mockAdd.mock.calls[0][1] as () => Promise<boolean>
      expect(await confirm()).toBe(true)
      expect((confirmOwner as jest.Mock).mock.calls).toEqual([
        [`ConnectedAgents.AddToRoomTitle ${JSON.stringify({ name: STUDY_BUDDY.name })}`],
      ])
      ;(confirmOwner as jest.Mock).mockResolvedValue({ ok: false, reason: 'cancelled' })
      expect(await confirm()).toBe(false)
      spy.mockRestore()
    })

    test("'notConfirmed': the sheet is as it was, with its button; nothing is listed again and no line is drawn", async () => {
      mockAdd.mockResolvedValueOnce('notConfirmed').mockResolvedValueOnce('notConfirmed').mockResolvedValue('added')
      const refresh = jest.fn(async () => undefined)
      const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
      mockRoomAgents.refresh = refresh
      pressAdd(tree)
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
      await waitFor(() => expect(mockAdd).toHaveBeenCalledTimes(1))
      await waitFor(() =>
        expect(tree.getByTestId(id('AgentRoomSheetAdd')).props.accessibilityState.disabled).toBe(false)
      )
      expect(tree.queryByTestId(id('AgentRoomSheetOutcome'))).toBeNull()
      expect(tree.queryByTestId(id('WhatItRemembersDone'))).toBeNull()
      expect(tree.getByTestId(id('AgentRoomSheetNotNow'))).toBeTruthy()
      // The button works again, as often as the phone is not confirmed, and then the add goes through.
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
      await waitFor(() => expect(mockAdd).toHaveBeenCalledTimes(2))
      await waitFor(() =>
        expect(tree.getByTestId(id('AgentRoomSheetAdd')).props.accessibilityState.disabled).toBe(false)
      )
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
      await waitFor(() => tree.getByTestId(id('WhatItRemembersDone')))
      expect(mockAdd).toHaveBeenCalledTimes(3)
    })

    test("'notConfirmed' after the flow was closed changes nothing", async () => {
      let answer: (o: string) => void = () => undefined
      mockAdd.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
      const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
      pressAdd(tree)
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetNotNow')))
      expect(tree.queryByTestId(id('AgentRoomSheet'))).toBeNull()
      await act(async () => answer('notConfirmed'))
      expect(tree.queryByTestId(id('AgentRoomSheet'))).toBeNull()
    })
  })

  test('"Not now" closes the sheet with nothing sent', async () => {
    const tree = await openRoomInfo({ addable: [STUDY_BUDDY] })
    pressAdd(tree)
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetNotNow')))
    expect(tree.queryByTestId(id('AgentRoomSheet'))).toBeNull()
    expect(mockAdd).not.toHaveBeenCalled()
  })

  test("'added' for an agent whose add put the persona's context in its access names that context", async () => {
    const spy = withParams()
    mockAdd.mockResolvedValue('added')
    const tree = await openRoomInfo({ addable: [INBOX_TRIAGE] })
    pressAdd(tree)
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    await waitFor(() => tree.getByTestId(id('WhatItRemembersDone')))
    expect(
      tree.getByText(
        `ConnectedAgents.WhatItRemembersRoomAccess {"persona":"${PERSONA}","context":"Personal","interpolation":{"escapeValue":false}}`
      )
    ).toBeTruthy()
    spy.mockRestore()
  })

  test('a row opens What it remembers on that agent', async () => {
    const spy = withParams()
    const tree = await openRoomInfo()
    fireEvent.press(tree.getByTestId(id('AgentRoomRow')))
    expect(
      tree.getByText(
        'ConnectedAgents.WhatItRemembersBodyInRooms {"name":"Notes helper","names":"Education, Healthcare","interpolation":{"escapeValue":false}}'
      )
    ).toBeTruthy()
    // The room's listing carries the context the add put in its access: the same one the add sheet named.
    expect(
      tree.getByText(
        `ConnectedAgents.WhatItRemembersRoomAccess {"persona":"${PERSONA}","context":"Personal","interpolation":{"escapeValue":false}}`
      )
    ).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('WhatItRemembersDone')))
    expect(tree.queryByTestId(id('WhatItRemembersDone'))).toBeNull()
    spy.mockRestore()
  })
})

describe('agentRoomSection: when the section shows', () => {
  test('absent when not offered, and when no agent is in the room and none can be added', () => {
    expect(agentRoomSection({ ...ROOM_AGENTS, offered: false })).toBeNull()
    expect(agentRoomSection({ ...ROOM_AGENTS, inRoom: [], addable: [] })).toBeNull()
    // control: an agent in the room with none to add still shows it, without "Add an agent".
    expect(agentRoomSection({ ...ROOM_AGENTS, addable: [] })).toEqual({
      agents: [NOTES_HELPER],
      persona: PERSONA,
      canAdd: false,
      setting: 'yes',
      tier: 'open',
    })
    expect(agentRoomSection({ ...ROOM_AGENTS, inRoom: [] })?.canAdd).toBe(true)
  })

  it('283.7: agents only of other personas: the section, with the line and nothing to add', () => {
    const elsewhere = { personaNames: ['Ada at home'], agents: 1 }
    expect(agentRoomSection({ ...ROOM_AGENTS, inRoom: [], addable: [], elsewhere, canPost: true })).toEqual({
      agents: [],
      persona: PERSONA,
      canAdd: false,
      setting: ROOM_AGENTS.setting,
      tier: ROOM_AGENTS.tier,
      elsewhere: { ...elsewhere, current: PERSONA, canConnect: true },
    })
    // #1437's review: "Connect an agent for" only where an agent of this persona could be added: an open room, a
    // community that said yes, and a member who can post. Otherwise the line alone.
    const none = { ...ROOM_AGENTS, inRoom: [], addable: [], elsewhere, canPost: true }
    for (const room of [
      { ...none, tier: 'attributed' as const },
      { ...none, setting: 'no' as const },
      { ...none, setting: 'notStated' as const },
      { ...none, canPost: false },
    ]) {
      expect(agentRoomSection(room)?.elsewhere).toEqual({ ...elsewhere, current: PERSONA, canConnect: false })
    }
    // CONTROL: an agent of this persona to add, or one in the room: the section as before, with no such line.
    expect(agentRoomSection({ ...ROOM_AGENTS, inRoom: [], elsewhere })?.elsewhere).toBeUndefined()
    expect(agentRoomSection({ ...ROOM_AGENTS, addable: [], elsewhere })?.elsewhere).toBeUndefined()
    // Not offered, or this room's persona has no name to say: absent, as before.
    expect(agentRoomSection({ ...ROOM_AGENTS, offered: false, inRoom: [], addable: [], elsewhere })).toBeNull()
    expect(agentRoomSection({ ...ROOM_AGENTS, persona: '', inRoom: [], addable: [], elsewhere })).toBeNull()
  })
})

describe('"Agents in this room"', () => {
  test('draws each agent with "AI agent" and "Belongs to <owner>", never its memories, and a row opens that agent', () => {
    const spy = withParams()
    const { props, tree } = drawSection({
      agents: [NOTES_HELPER, { agentId: 'agent-bare', name: 'Bare', memoryNames: [], owner: 'Noor & Ada' }],
    })
    const rows = tree.getAllByTestId(id('AgentRoomRow'))
    expect(rows).toHaveLength(2)
    expect(tree.getAllByText('Rooms.AgentBadge')).toHaveLength(2)
    // The owner, drawn as text (not escaped), in place of the memory line: D55, plan §6 (the room-copy brief, item 3).
    const belongsTo = (owner: string) =>
      new RegExp(
        `ConnectedAgents.BelongsTo {"owner":"${owner}","interpolation":{"escapeValue":false}}`.replace(
          /[.*+?^${}()|[\]\\]/g,
          '\\$&'
        )
      )
    expect(rows[0]).toHaveTextContent(belongsTo(PERSONA))
    expect(rows[1]).toHaveTextContent(belongsTo('Noor & Ada'))
    // No memory line, for an agent with memories or without.
    expect(JSON.stringify(tree.toJSON())).not.toMatch(/AgentMemory|AgentNoMemory|Education/)
    expect(tree.getByText(`ConnectedAgents.AgentsUseEveryRoom {"persona":"${PERSONA}"}`)).toBeTruthy()
    fireEvent.press(rows[1])
    expect(props.onOpenAgent).toHaveBeenCalledWith('agent-bare')
    spy.mockRestore()
  })

  test('an agent whose owner has no name draws no owner line, and still no memory line', () => {
    const { tree } = drawSection({ agents: [{ ...NOTES_HELPER, owner: '' }] })
    const row = tree.getByTestId(id('AgentRoomRow'))
    expect(keysInOrder(tree.toJSON())).not.toContain('ConnectedAgents.BelongsTo')
    expect(row).not.toHaveTextContent(/Memory|Education/)
    // control: with an owner, the line is there.
    const named = drawSection().tree
    expect(keysInOrder(named.toJSON())).toContain('ConnectedAgents.BelongsTo')
  })

  test.each([
    ['yes', false, undefined],
    ['no', true, 'ConnectedAgents.CommunityNo'],
    // 283.11: as a member who is not a curator or admin, only they can (Alberto: curators may add).
    ['notStated', true, 'Rooms.OnlyCuratorsAddAgents'],
  ] as const)('setting %s: "Add an agent" is enabled only on yes (PLAN:1361)', (setting, off, line) => {
    const { props, tree } = drawSection({ setting })
    const add = tree.getByTestId(id('AgentRoomAdd'))
    expect(add.props.accessibilityState).toEqual({ disabled: off })
    fireEvent.press(add)
    expect(props.onAdd).toHaveBeenCalledTimes(off ? 0 : 1)
    const why = tree.queryByTestId(id('AgentRoomSetting'))
    if (line) expect(why?.props.children).toBe(line)
    else expect(why).toBeNull()
    // No "Add anyway" (PLAN:644): the row is the only way to add, and it is off.
    expect(texts(tree).filter((k) => /Anyway/i.test(k))).toEqual([])
  })

  test('an attributed room: "Add an agent" is off with AgentsNotInAttributed even on yes, and no every-room note', () => {
    const { props, tree } = drawSection({ tier: 'attributed', setting: 'yes' })
    // control: drop the tier check in addOffReason, and this fails.
    const add = tree.getByTestId(id('AgentRoomAdd'))
    expect(add.props.accessibilityState).toEqual({ disabled: true })
    fireEvent.press(add)
    expect(props.onAdd).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('AgentRoomSetting')).props.children).toBe('ConnectedAgents.AgentsNotInAttributed')
    expect(tree.queryByTestId(id('AgentRoomNote'))).toBeNull()
    // The tier comes before the setting: an attributed room shows this line only.
    for (const setting of ['no', 'notStated'] as const) {
      const other = drawSection({ tier: 'attributed', setting }).tree
      expect(texts(other)).toContain('ConnectedAgents.AgentsNotInAttributed')
      expect(texts(other)).not.toContain('ConnectedAgents.CommunityNo')
      expect(texts(other)).not.toContain('ConnectedAgents.CommunityNotStated')
    }
  })

  test('an attributed room with an agent in it and none to add still says what applies, in place of the note', () => {
    const { tree } = drawSection({ tier: 'attributed', canAdd: false })
    expect(tree.queryByTestId(id('AgentRoomAdd'))).toBeNull()
    expect(tree.getByTestId(id('AgentRoomSetting')).props.children).toBe('ConnectedAgents.AgentsNotInAttributed')
    expect(tree.queryByTestId(id('AgentRoomNote'))).toBeNull()
  })

  test('no agent to add: no "Add an agent" row and no setting line, in an open room', () => {
    const { tree } = drawSection({ canAdd: false, setting: 'no' })
    expect(tree.queryByTestId(id('AgentRoomAdd'))).toBeNull()
    expect(tree.queryByTestId(id('AgentRoomSetting'))).toBeNull()
    expect(tree.getByTestId(id('AgentRoomNote'))).toBeTruthy()
  })
})

describe('the agent picker', () => {
  test('draws one row per agent it is given, and a row picks that agent', () => {
    const spy = withParams()
    const props = { agents: [INBOX_TRIAGE, STUDY_BUDDY], onPick: jest.fn(), onClose: jest.fn() }
    const tree = show(<AgentPickerSheet {...props} />)
    // fb's hook leaves out an expired agent and one already in the room; the view draws only what it is given.
    const rows = tree.getAllByTestId(id('AgentPickerRow'))
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual([
      'Inbox triage, Rooms.AgentBadge',
      'Study buddy, Rooms.AgentBadge',
    ])
    fireEvent.press(rows[1])
    expect(props.onPick).toHaveBeenCalledWith(STUDY_BUDDY.agentId)
    // No heading: the plan gives the picker no words; a screen reader hears "Add my agent".
    expect(tree.getByTestId(id('AgentPickerSheet')).props.accessibilityLabel).toBe('ConnectedAgents.AddMyAgent')
    // control: the only words drawn are the agents' names and "AI agent".
    expect(texts(tree)).toEqual(['Rooms.AgentBadge', 'Rooms.AgentBadge'])
    spy.mockRestore()
  })
})

describe('the add sheet', () => {
  test('with widensContext: AddToRoomBodyAllRooms and the memory notice, in order title, notices, buttons', () => {
    const { tree } = drawSheet()
    // control: the notices come before the buttons; moving the buttons up fails this.
    expect(texts(tree)).toEqual([
      'ConnectedAgents.AddToRoomTitle',
      'ConnectedAgents.AddToRoomBodyAllRooms',
      'ConnectedAgents.AddRoomMemoryNotice',
      'ConnectedAgents.AddToRoom',
      'Global.NotNow',
    ])
  })

  test('the persona and the context reach the words', () => {
    const spy = withParams()
    const { tree } = drawSheet()
    expect(tree.getByText(`ConnectedAgents.AddToRoomBodyAllRooms {"persona":"${PERSONA}"}`)).toBeTruthy()
    // The persona and its context, the same pair "What it remembers" names once the agent is in (12-05).
    expect(
      tree.getByText(`ConnectedAgents.AddRoomMemoryNotice {"persona":"${PERSONA}","context":"Personal"}`)
    ).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.AddToRoomTitle {"name":"Inbox triage"}')).toBeTruthy()
    spy.mockRestore()
  })

  test('a context named as the persona (case and spacing aside): the notice names the persona once', () => {
    const spy = withParams()
    const { tree } = drawSheet({ widensContext: `  ${PERSONA.toUpperCase().replace(' ', '  ')} ` })
    expect(tree.getByText(`ConnectedAgents.AddRoomMemoryNoticePersona {"persona":"${PERSONA}"}`)).toBeTruthy()
    expect(tree.queryByText(/ConnectedAgents\.AddRoomMemoryNotice /)).toBeNull()
    spy.mockRestore()
  })

  test("control: a context that only starts with the persona's name keeps the quoted form", () => {
    const spy = withParams()
    const { tree } = drawSheet({ widensContext: `${PERSONA} notes` })
    expect(
      tree.getByText(`ConnectedAgents.AddRoomMemoryNotice {"persona":"${PERSONA}","context":"${PERSONA} notes"}`)
    ).toBeTruthy()
    expect(tree.queryByText(/AddRoomMemoryNoticePersona/)).toBeNull()
    spy.mockRestore()
  })

  test('without widensContext: AddToRoomBodyAlready and no memory notice', () => {
    const { tree } = drawSheet({ name: STUDY_BUDDY.name, widensContext: undefined })
    expect(texts(tree)).toEqual([
      'ConnectedAgents.AddToRoomTitle',
      'ConnectedAgents.AddToRoomBodyAlready',
      'ConnectedAgents.AddToRoom',
      'Global.NotNow',
    ])
    expect(tree.queryByTestId(id('AgentRoomSheetMemory'))).toBeNull()
  })

  test('its first accessibility focus is the title, and no button takes it', () => {
    // React Native's jest setup already mocks it, with the earlier tests' calls: start from none.
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined)
    focus.mockClear()
    const { tree } = drawSheet()
    // What is asked to take focus (jest's View is a component instance, with its props): the title, once.
    type Target = { props?: { accessibilityRole?: string } }
    const asked = (focus.mock.calls as unknown as [Target, string][])
      .filter(([, event]) => event === 'focus')
      .map(([target]) => target.props)
    expect(asked.filter((p) => p?.accessibilityRole === 'header')).toHaveLength(1)
    expect(asked.filter((p) => p?.accessibilityRole === 'button')).toEqual([])
    for (const key of ['AgentRoomSheetAdd', 'AgentRoomSheetNotNow']) {
      const button = tree.getByTestId(id(key))
      expect(button.props.autoFocus).toBeUndefined()
      expect(button.props.hasTVPreferredFocus).toBeUndefined()
    }
  })

  test('a double press calls onAdd once, and "Add to room" is off while the add runs', () => {
    const { props, tree } = drawSheet()
    // Two presses in the same frame, before the re-render that disables the button: only the ref stops the second.
    // The touchable itself (the host view under it has no onPress), so both presses reach the sheet's handler.
    const press = tree
      .UNSAFE_getAllByProps({ testID: id('AgentRoomSheetAdd') })
      .map((node) => node.props.onPress)
      .find((onPress) => typeof onPress === 'function') as () => void
    act(() => {
      press()
      press()
    })
    // And a press after the re-render, on the disabled button.
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
    // control: without the once-only ref (`sent`), the two presses in one frame each call onAdd.
    expect(props.onAdd).toHaveBeenCalledTimes(1)
    expect(tree.getByTestId(id('AgentRoomSheetAdd')).props.accessibilityState).toMatchObject({ disabled: true })
    // "Not now" stays: closing the sheet does not undo or repeat the add.
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetNotNow')))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  const LINES: Record<Exclude<AddRoomOutcome, 'added'>, string> = {
    refused: 'ConnectedAgents.AddRoomRefused',
    unreachable: 'ConnectedAgents.AddRoomUnreachable',
    notAddable: 'ConnectedAgents.AddRoomNotAddable',
    accessChanged: 'ConnectedAgents.MemoryAccessChanged',
    settingNo: 'ConnectedAgents.CommunityNo',
    settingNotStated: 'ConnectedAgents.CommunityNotStated',
  }

  test('each outcome has its own line: no two share one', () => {
    const lines = Object.values(LINES)
    expect(new Set(lines).size).toBe(lines.length)
  })

  test.each(Object.entries(LINES))(
    '%s shows its own line and "Done", and "Add to room" is gone for good, with no "Try again"',
    async (outcome, line) => {
      const { props, tree } = drawSheet()
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetAdd')))
      tree.rerender(
        <BasicAppContext>
          <AgentRoomSheet {...props} outcome={outcome as AddRoomOutcome} />
        </BasicAppContext>
      )
      await act(async () => undefined)
      expect(tree.getByTestId(id('AgentRoomSheetOutcome')).props.children).toBe(line)
      expect(tree.queryByTestId(id('AgentRoomSheetAdd'))).toBeNull()
      expect(tree.queryByTestId(id('AgentRoomSheetNotNow'))).toBeNull()
      expect(texts(tree).filter((k) => /TryAgain|Retry/.test(k))).toEqual([])
      fireEvent.press(tree.getByTestId(id('AgentRoomSheetDone')))
      expect(props.onClose).toHaveBeenCalledTimes(1)
      expect(props.onAdd).toHaveBeenCalledTimes(1)
    }
  )

  test("the outcome's line names the agent", () => {
    const spy = withParams()
    const { tree } = drawSheet({ outcome: 'refused' })
    expect(tree.getByTestId(id('AgentRoomSheetOutcome')).props.children).toBe(
      'ConnectedAgents.AddRoomRefused {"name":"Inbox triage"}'
    )
    spy.mockRestore()
  })

  test("'accessChanged' is a repair, called by useAgentActions().restore from AgentDetails' Restore: \"See details\" opens it", () => {
    // The read-back of `act` was not exactly the bound memories plus the persona's context (PLAN:1361).
    const { props, tree } = drawSheet({ outcome: 'accessChanged' })
    fireEvent.press(tree.getByTestId(id('AgentRoomSheetSeeDetails')))
    expect(props.onSeeDetails).toHaveBeenCalledTimes(1)
    // control: only this outcome offers it.
    expect(drawSheet({ outcome: 'refused' }).tree.queryByTestId(id('AgentRoomSheetSeeDetails'))).toBeNull()
  })

  test('\'added\' draws no outcome line, and "Add to room" stays off: the flow moves on to What it remembers', () => {
    const { tree } = drawSheet({ outcome: 'added' })
    expect(tree.queryByTestId(id('AgentRoomSheetOutcome'))).toBeNull()
    expect(tree.getByTestId(id('AgentRoomSheetAdd')).props.accessibilityState).toMatchObject({ disabled: true })
  })
})

describe('"What it remembers"', () => {
  test("names the agent's memories, one row each, then the persona's rooms, the note and the buttons", () => {
    const spy = withParams()
    const props = { onDone: jest.fn(), onConnectAnother: jest.fn() }
    const tree = show(
      <WhatItRemembersSheet
        name={NOTES_HELPER.name}
        persona={PERSONA}
        memoryNames={NOTES_HELPER.memoryNames}
        {...props}
      />
    )
    expect(
      tree.getByText('ConnectedAgents.WhatItRemembers {"name":"Notes helper","interpolation":{"escapeValue":false}}')
    ).toBeTruthy()
    expect(
      tree.getByText(
        'ConnectedAgents.WhatItRemembersBody {"name":"Notes helper","names":"Education, Healthcare","interpolation":{"escapeValue":false}}'
      )
    ).toBeTruthy()
    expect(tree.getAllByTestId(id('WhatItRemembersRow')).map((r) => r.props.accessibilityRole)).toEqual([
      undefined,
      undefined,
    ])
    expect(tree.getByText(`ConnectedAgents.CanUseEveryRoomAs {"persona":"${PERSONA}"}`)).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('WhatItRemembersDone')))
    fireEvent.press(tree.getByTestId(id('WhatItRemembersConnectAnother')))
    expect(props.onDone).toHaveBeenCalledTimes(1)
    expect(props.onConnectAnother).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })

  test('with a room context: the access line comes after the rooms line and before the note', () => {
    const tree = show(
      <WhatItRemembersSheet
        name={NOTES_HELPER.name}
        persona={PERSONA}
        memoryNames={NOTES_HELPER.memoryNames}
        roomContext="Personal"
        onDone={jest.fn()}
        onConnectAnother={jest.fn()}
      />
    )
    expect(texts(tree)).toEqual([
      'ConnectedAgents.WhatItRemembers',
      'ConnectedAgents.WhatItRemembersBodyInRooms',
      'ConnectedAgents.CanUseEveryRoomAs',
      'ConnectedAgents.WhatItRemembersRoomAccess',
      'ConnectedAgents.MemoryIsText',
      'Global.Done',
      'ConnectedAgents.ConnectAnotherAgent',
    ])
  })

  test.each([
    ['named as the persona', 'Ada  AT example college', 'ConnectedAgents.WhatItRemembersRoomAccessPersona', false],
    ['named on its own', 'Personal', 'ConnectedAgents.WhatItRemembersRoomAccess', true],
  ])(
    'a room context %s: the access line names the persona once, and the context only when it differs',
    (_, ctx, key, quoted) => {
      const spy = withParams()
      const tree = show(
        <WhatItRemembersSheet
          name={NOTES_HELPER.name}
          persona="Ada at Example College"
          memoryNames={NOTES_HELPER.memoryNames}
          roomContext={ctx}
          onDone={jest.fn()}
          onConnectAnother={jest.fn()}
        />
      )
      const line = tree.getByTestId(id('WhatItRemembersRoomAccess')).props.children as string
      expect(line.startsWith(`${key} `)).toBe(true)
      expect(line.includes('"context"')).toBe(quoted)
      spy.mockRestore()
    }
  )

  test.each([
    ['with a room context', 'Personal', 'ConnectedAgents.WhatItRemembersBodyInRooms'],
    ['without one (control)', undefined, 'ConnectedAgents.WhatItRemembersBody'],
  ])('the body %s: "Your VTA keeps it to them." only where its access holds nothing else', (_, ctx, key) => {
    const tree = show(
      <WhatItRemembersSheet
        name={NOTES_HELPER.name}
        persona={PERSONA}
        memoryNames={NOTES_HELPER.memoryNames}
        roomContext={ctx}
        onDone={jest.fn()}
        onConnectAnother={jest.fn()}
      />
    )
    expect(texts(tree)[1]).toBe(key)
  })

  test('an agent with no memory: WhatItRemembersNone, and no rows', () => {
    const tree = show(
      <WhatItRemembersSheet
        name="Bare"
        persona={PERSONA}
        memoryNames={[]}
        onDone={jest.fn()}
        onConnectAnother={jest.fn()}
      />
    )
    // control: the body with an empty list would read "…in every room it is in: . Your VTA…"; it is never drawn.
    expect(texts(tree)).toEqual([
      'ConnectedAgents.WhatItRemembers',
      'ConnectedAgents.WhatItRemembersNone',
      'ConnectedAgents.CanUseEveryRoomAs',
      'ConnectedAgents.MemoryIsText',
      'Global.Done',
      'ConnectedAgents.ConnectAnotherAgent',
    ])
    expect(tree.queryByTestId(id('WhatItRemembersRow'))).toBeNull()
  })
})
