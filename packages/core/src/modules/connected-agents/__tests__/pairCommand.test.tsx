/**
 * The filled-in pairing command, a stopgap until D63 (Alberto, 12-02): the command itself, the row that shares it
 * with Share and links to the getting-started page, where it is drawn (the connect form and the scan view's paste step), and the hook that fills it from
 * the VTA this phone administers and this phone's own key.
 */
import { act, fireEvent, render, renderHook, within } from '@testing-library/react-native'
import i18n from 'i18next'
import React from 'react'
import { Linking, Share } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import en from '../../../localization/en/en.json'
import { vtaAgent, type VtaAgentState } from '../../trust-tasks/module/vtaAgent'
import PairCommandRow from '../components/PairCommandRow'
import {
  GETTING_STARTED_URL,
  INSTALL_COMMAND,
  MARKETPLACE_ADD_COMMAND,
  MARKETPLACE_REMOVE_COMMAND,
  pairCommand,
  pairShareText,
  PLUGIN_BIN,
  PLUGIN_INSTALL_COMMAND,
  PLUGIN_REPO,
  PLUGIN_TAG,
  ROOM_SESSION_COMMAND,
  START_COMMAND,
  usePairCommand,
} from '../pairCommand'
import ConnectAgentForm, { ConnectGuard } from '../screens/ConnectAgentForm'
import ConnectScanView from '../screens/ConnectScanView'

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const VTA = 'did:webvh:QmAbc123:vta.example.com:mine'
const PHONE = 'did:peer:2.Vz6MkThisPhone00000001'
const COMMAND = `~/.cargo/bin/vta-agent-memory pair --vta-did ${VTA} --granter-did ${PHONE}`
const INSTALL =
  'curl -fsSL https://raw.githubusercontent.com/albertoleon7794/vta-agent-memory/v0.8.4-fork.16/scripts/install.sh | VTA_AGENT_MEMORY_REPO=albertoleon7794/vta-agent-memory bash -s -- --version v0.8.4-fork.16'
const MARKETPLACE =
  "claude plugin marketplace add 'https://github.com/albertoleon7794/vta-agent-memory.git#v0.8.4-fork.16'"
const PLUGIN = 'claude plugin install vta-agent-memory@vta-agent-memory --scope project'
const REMOVE = 'claude plugin marketplace remove vta-agent-memory'
/** What Share sends under the test i18n, which returns the key. */
const SHARED = [
  'ConnectedAgents.PairShareStepInstall',
  INSTALL,
  MARKETPLACE,
  PLUGIN,
  'ConnectedAgents.PairShareInstallAgain',
  REMOVE,
  '',
  'ConnectedAgents.PairShareStep1',
  COMMAND,
  '',
  'ConnectedAgents.PairShareStep2',
  'claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory',
  '',
  'ConnectedAgents.PairShareStep3',
  '~/.cargo/bin/vta-agent-memory room-session',
].join('\n')

afterEach(() => jest.restoreAllMocks())

describe('pairCommand', () => {
  it('fills in the VTA and this phone as the granter', () => {
    expect(pairCommand(VTA, PHONE)).toBe(COMMAND)
  })

  it('gives nothing while either is unknown, so no line shows with a gap', () => {
    expect(pairCommand(undefined, PHONE)).toBeUndefined()
    expect(pairCommand(VTA, undefined)).toBeUndefined()
    expect(pairCommand('', PHONE)).toBeUndefined()
  })

  it('gives nothing for a value a shell would read differently, or that is not a DID', () => {
    for (const bad of [
      'did:web:a b',
      'did:web:a;rm',
      'did:web:$(x)',
      "did:web:a'b",
      'https://vta.example.com',
      // Text before "did:" (pins the start of the check) and a line break (pins its end).
      '$(x)did:web:a',
      'x;did:web:a',
      'x;rm -rf ~;did:web:a',
      'did:web:a\nrm',
    ])
      expect([bad, pairCommand(bad, PHONE), pairCommand(VTA, bad)]).toEqual([bad, undefined, undefined])
  })
})

describe('pairShareText: four numbered steps', () => {
  it('in English, word for word: install the plugin, pair, start the agent in the same folder, then the room session', async () => {
    const t = i18n.createInstance()
    await t.init({ lng: 'en', resources: { en: { translation: en } } })
    expect(pairShareText(COMMAND, t.t.bind(t))).toBe(
      [
        '1. Install the plugin (macOS or Linux). Run these in the folder you will start your agent from:',
        INSTALL,
        MARKETPLACE,
        PLUGIN,
        "If the marketplace line says its source doesn't match, you added the plugin before: run this, then the last two lines again:",
        REMOVE,
        '',
        '2. Pair it with Keyring:',
        COMMAND,
        '',
        '3. When that finishes, start your agent in the same folder as step 1, then say hi:',
        'claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory',
        '',
        '4. For rooms, run this once and log in; you can close it after. Your agent then answers room mentions in the background:',
        '~/.cargo/bin/vta-agent-memory room-session',
      ].join('\n')
    )
  })

  it('CONTROL: each command is alone on its line, exactly as it runs, so copying the line copies only it', () => {
    const lines = pairShareText(COMMAND, ((key: string) => key) as never).split('\n')
    for (const line of [INSTALL_COMMAND, MARKETPLACE_ADD_COMMAND, PLUGIN_INSTALL_COMMAND, MARKETPLACE_REMOVE_COMMAND])
      expect(lines.filter((l) => l === line)).toHaveLength(1)
    expect(lines.filter((l) => l === COMMAND)).toHaveLength(1)
    expect(lines.filter((l) => l === START_COMMAND)).toHaveLength(1)
    expect(lines.filter((l) => l === ROOM_SESSION_COMMAND)).toHaveLength(1)
    // Install comes first: every later line needs the plugin. Then pair: the agent reads the pairing when it starts.
    expect(lines.indexOf(INSTALL_COMMAND)).toBeLessThan(lines.indexOf(MARKETPLACE_ADD_COMMAND))
    expect(lines.indexOf(MARKETPLACE_ADD_COMMAND)).toBeLessThan(lines.indexOf(PLUGIN_INSTALL_COMMAND))
    expect(lines.indexOf(PLUGIN_INSTALL_COMMAND)).toBeLessThan(lines.indexOf(COMMAND))
    // The room session comes last: run once to log in, after which the started agent answers rooms in the background.
    expect(lines.indexOf(COMMAND)).toBeLessThan(lines.indexOf(START_COMMAND))
    expect(lines.indexOf(START_COMMAND)).toBeLessThan(lines.indexOf(ROOM_SESSION_COMMAND))
  })

  it("starts the agent with the plugin's own command at v0.8.4-fork.12 (its README; the getting-started page step 4)", () => {
    // Pinned here, not read from the page: a page edit is a docs-only change that runs no app test.
    expect(START_COMMAND).toBe(
      'claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory'
    )
  })

  it("starts the room session with the plugin's own command at v0.8.4-fork.12 (its README; the getting-started page step 6)", () => {
    // Pinned here, as START_COMMAND is: the page's step 6 gives the same line, run once to log in.
    expect(ROOM_SESSION_COMMAND).toBe('~/.cargo/bin/vta-agent-memory room-session')
  })
})

describe('the install lines: our fork, at one exact tag', () => {
  it('names the fork and the tag on every line, the script and the release alike, and the marketplace at that tag', () => {
    expect(PLUGIN_REPO).toBe('albertoleon7794/vta-agent-memory')
    expect(PLUGIN_TAG).toMatch(/^v\d+\.\d+\.\d+-fork\.\d+$/)
    expect(INSTALL_COMMAND).toContain(`raw.githubusercontent.com/${PLUGIN_REPO}/${PLUGIN_TAG}/scripts/install.sh`)
    expect(INSTALL_COMMAND).toContain(`VTA_AGENT_MEMORY_REPO=${PLUGIN_REPO} bash`)
    expect(INSTALL_COMMAND).toMatch(new RegExp(`--version ${PLUGIN_TAG.replace(/\./g, '\\.')}$`))
    expect(MARKETPLACE_ADD_COMMAND).toBe(
      `claude plugin marketplace add 'https://github.com/${PLUGIN_REPO}.git#${PLUGIN_TAG}'`
    )
    // pair and room-session run the binary install.sh put in ~/.cargo/bin, found on a computer with no Rust on its PATH.
    expect(pairCommand(VTA, PHONE)!.startsWith(`${PLUGIN_BIN} pair `)).toBe(true)
    expect(ROOM_SESSION_COMMAND.startsWith(`${PLUGIN_BIN} `)).toBe(true)
  })

  it('CONTROL: never upstream, never "latest", never a branch: each would install another plugin than the one tested', () => {
    for (const line of [INSTALL_COMMAND, MARKETPLACE_ADD_COMMAND])
      expect([line, /OpenVTC|latest|\/main\/|#main/.test(line)]).toEqual([line, false])
    for (const bad of [
      'curl -fsSL https://raw.githubusercontent.com/OpenVTC/vta-agent-memory/main/scripts/install.sh | bash',
      "claude plugin marketplace add 'https://github.com/albertoleon7794/vta-agent-memory.git#main'",
    ])
      expect(/OpenVTC|latest|\/main\/|#main/.test(bad)).toBe(true)
  })
})

describe('PairCommandRow', () => {
  /** Every text on screen, joined: the command, or any DID in it, must not be among them. */
  const drawn = (tree: ReturnType<typeof show>) => JSON.stringify(tree.toJSON())

  it('shows one line and Share, and Share hands the three steps to the share sheet; no command is drawn', () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction })
    const tree = show(<PairCommandRow command={COMMAND} />)
    expect(tree.getByText('ConnectedAgents.PairCommandShareLine')).toBeTruthy()
    expect(tree.getByTestId(id('PairCommandShare'))).toHaveTextContent(/Global\.Share$/)
    expect(drawn(tree)).not.toContain('did:')
    expect(drawn(tree)).not.toContain('vta-agent-memory')
    fireEvent.press(tree.getByTestId(id('PairCommandShare')))
    expect(share).toHaveBeenCalledTimes(1)
    expect(share).toHaveBeenCalledWith({ message: SHARED })
    expect(drawn(tree)).not.toContain('claude --')
  })

  it('"How to set it up" opens the getting-started page, with a command or without one', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
    for (const command of [COMMAND, undefined]) {
      const tree = show(<PairCommandRow command={command} />)
      fireEvent.press(tree.getByTestId(id('PairCommandHowTo')))
      tree.unmount()
    }
    expect(open.mock.calls).toEqual([[GETTING_STARTED_URL], [GETTING_STARTED_URL]])
    expect(GETTING_STARTED_URL).toBe(
      'https://github.com/berkmancenter/keyring-wallet/blob/main/docs/AGENT_CONNECT_GETTING_STARTED.md'
    )
    expect(GETTING_STARTED_URL).toMatch(
      /^https:\/\/github\.com\/berkmancenter\/keyring-wallet\/blob\/.+\/docs\/AGENT_CONNECT_GETTING_STARTED\.md$/
    )
  })

  it('CONTROL: without a command, the line stands with no Share, and nothing can be shared', () => {
    const share = jest.spyOn(Share, 'share')
    const tree = show(<PairCommandRow />)
    expect(tree.getByText('ConnectedAgents.PairCommandShareLine')).toBeTruthy()
    expect(tree.queryByTestId(id('PairCommandShare'))).toBeNull()
    expect(share).not.toHaveBeenCalled()
  })
})

// eb (283.x): the command and "How to set it up" come before any scanner: at the top of the scan view in both of its
// steps, and on the first-time AI agents tab; the connect form, which leads to the scanner, no longer repeats it.
describe('where it is drawn', () => {
  it('the scan view draws the row at the top, over the camera and over the paste step, never in the paste panel', () => {
    const tree = show(<ConnectScanView camera={null} onLink={jest.fn()} pairCommand={COMMAND} />)
    expect(within(tree.getByTestId(id('ConnectScanTop'))).getByTestId(id('PairCommandShare'))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('ConnectScanPaste')))
    expect(within(tree.getByTestId(id('ConnectScanTop'))).getByTestId(id('PairCommandShare'))).toBeTruthy()
    expect(within(tree.getByTestId(id('ConnectScanPastePanel'))).queryByTestId(id('PairCommandRow'))).toBeNull()
    expect(JSON.stringify(tree.toJSON())).not.toContain('did:')
  })

  it('without a command, the row has its line and no Share', () => {
    const tree = show(<ConnectScanView camera={null} onLink={jest.fn()} />)
    expect(tree.getByTestId(id('PairCommandRow'))).toBeTruthy()
    expect(tree.queryByTestId(id('PairCommandShare'))).toBeNull()
  })

  it('the connect form no longer draws the row: the scanner it leads to does', () => {
    const tree = show(<ConnectAgentForm guard={'ok' as ConnectGuard} onContinue={jest.fn()} onClose={jest.fn()} />)
    expect(tree.queryByTestId(id('PairCommandRow'))).toBeNull()
  })
})

describe('usePairCommand', () => {
  const state = (over: Partial<VtaAgentState>) =>
    jest.spyOn(vtaAgent, 'getState').mockReturnValue({ ...vtaAgent.getState(), ...over } as VtaAgentState)

  it('fills it from the linked VTA and this phone’s manager key', () => {
    state({ link: { kind: 'linked', vtaDid: VTA } as VtaAgentState['link'], managerDid: PHONE })
    const { result } = renderHook(() => usePairCommand())
    expect(result.current).toBe(COMMAND)
  })

  it('CONTROL: gives nothing while the phone is not linked, or has no manager key yet', () => {
    state({ link: { kind: 'notLinked' } as VtaAgentState['link'], managerDid: PHONE })
    expect(renderHook(() => usePairCommand()).result.current).toBeUndefined()
    state({ link: { kind: 'linked', vtaDid: VTA } as VtaAgentState['link'], managerDid: undefined })
    act(() => undefined)
    expect(renderHook(() => usePairCommand()).result.current).toBeUndefined()
  })
})
