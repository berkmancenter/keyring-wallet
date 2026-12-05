/**
 * The HCP V0 demo script, driven through Keyring's own screens (step 7.27; the lab-run doc's "The script", steps 3,
 * 4, 6 and 8): scan the agent's link on "AI agents", name it, type the number, approve the six §5.1 effects behind the
 * phone's face or fingerprint check, see its details, turn "Answers on" on there, add the memory "I'm vegetarian"
 * from its details, see the agent in the list, revoke it, see "Telling…" become "was told at <time>", open its details
 * again from its card, and open "What <name> saw" from there: the read, for its purpose, and the told notice.
 *
 * Nothing about the HCP lane is mocked: the screens run the real hooks over the real `HcpConnectionStore` (in-memory
 * records), the real approve flow, revoke and notice poll. The VTA is a fake that checks every request against the
 * pinned HCP, audit and directive schemas and keeps an audit log the way the VTA does (`grant.issued` on approval, `grant.revoked`
 * on revoke, the agent's `context.read` and its acknowledged notice). The consent request is
 * `fixtures/hcpApproval.ts`'s, the six §5.1 kinds as in the c6 replay. Navigation is followed by hand: each screen's
 * `navigate` call is checked, then the next screen is drawn with those params.
 */
import type { Agent } from '@credo-ts/core'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import {
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
} from '../../../modules/connected-agents/ConnectedAgentsProvider'
import type { HcpApprovalSource } from '../../../modules/connected-agents/hcp/approvals'
import { hcpConnectLink } from '../../../modules/connected-agents/hcp/connectLink'
import { hcpText } from '../../../modules/connected-agents/hcp/copy'
import { HCP_GRANT_ISSUED_EVENT } from '../../../modules/connected-agents/hcp/grantId'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import { HcpPortsProvider, type HcpPorts } from '../../../modules/connected-agents/hcp/hooks'
import { HCP_MEMORY_CATEGORY } from '../../../modules/connected-agents/hcp/newMemory'
import {
  HCP_DISCLOSURES_SUMMARY,
  HCP_GRANTS_REVOKE,
  HCP_ENTRIES_CREATE,
} from '../../../modules/connected-agents/hcp/types'
import { HcpConnectionStore } from '../../../modules/connected-agents/hcp/store'
import { hcpSubjectStore } from '../../../modules/connected-agents/hcp/subject'
import { HCP_AUDIT_READ } from '../../../modules/connected-agents/hcp/whatItSaw/audit'
import {
  directiveAnswer,
  directiveSetSchemas,
} from '../../../modules/connected-agents/hcp/answersOn/__tests__/fixtures/directiveSchema'
import { HCP_DIRECTIVES_SET } from '../../../modules/connected-agents/hcp/answersOn/directive'
import { HcpAnswersStore } from '../../../modules/connected-agents/hcp/answersOn/store'
import { whatItSawSchemas } from '../../../modules/connected-agents/hcp/whatItSaw/__tests__/fixtures/whatItSawSchemas'
import { hcpWhatItSawText } from '../../../modules/connected-agents/hcp/whatItSaw/view'
import {
  CLIENT_VID,
  GRANT,
  GRANT_EXPIRES_AT,
  HELD_AT,
  hcpApproval,
  NUMBER,
  ROWS,
  THREAD,
  UUID,
} from '../../../modules/connected-agents/hcp/__tests__/fixtures/hcpApproval'
import {
  expectValid,
  hcpSchemas,
  type HcpValidators,
} from '../../../modules/connected-agents/hcp/__tests__/fixtures/hcpSchemas'
import { confirmOwner } from '../../../modules/trust-tasks/module/ownerConfirm'
import type { VtiApproval } from '../../../modules/trust-tasks/module/vtaAgent'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { formatAgentTime } from '../AgentDetailsScreen'
import AiAgentsScreen from '../AiAgentsScreen'
import HcpAgentDetailsScreen from '../HcpAgentDetailsScreen'
import HcpConnectScreen from '../HcpConnectScreen'
import HcpNewMemoryScreen from '../HcpNewMemoryScreen'
import HcpWhatItSawScreen from '../HcpWhatItSawScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// The tab's list: by default as the Developer switch drew it (HCP on means a VTA that serves the lane); a test may
// set the lane itself (hcpServed.test and useHcpLane.test cover the discovery).
const mockLane: { current?: 'checking' | 'hcp' | 'base' } = {}
jest.mock('../../../modules/connected-agents/hcp/useHcpLane', () => ({
  useHcpLane: () =>
    mockLane.current ??
    (jest.requireActual('../../../modules/connected-agents/hcp/hcpFlag').isHcpEnabled() ? 'hcp' : 'base'),
  useHcpPullRecheck: () => () => undefined,
}))
// "Answers other people" is drawn only when the VTA lists hcp/directives/set/0.1: the demo's VTA answers that task, so
// it lists it (agentRoutes.test covers the list itself, through vtaAgent.servedTypes).
jest.mock('../../../modules/connected-agents/hcp/useHcpTaskServed', () => ({
  useHcpTaskServed: (task: string) =>
    task === jest.requireActual('../../../modules/connected-agents/hcp/answersOn/directive').HCP_DIRECTIVES_SET,
}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('../../../modules/trust-tasks/module/ownerConfirm', () => ({
  confirmOwner: jest.fn(async () => ({ ok: true })),
  // The lock HcpConnect's Approve names ("Approve with Face ID").
  ownerLockKind: jest.fn(async () => 'faceId'),
}))
jest.mock('../../../components/misc/ScanCamera', () => ({ __esModule: true, default: () => null }))
jest.mock('react-native-permissions', () => ({
  PERMISSIONS: { IOS: { CAMERA: 'camera' }, ANDROID: { CAMERA: 'camera' } },
  RESULTS: { GRANTED: 'granted' },
  request: jest.fn(async () => 'denied'),
}))

const S: HcpValidators = { ...hcpSchemas(), ...whatItSawSchemas(), [HCP_DIRECTIVES_SET]: directiveSetSchemas() }
/** The directive the fake VTA answers a `directives/set` with. */
const DIRECTIVE = 'urn:uuid:d5f7b9c1-3e2a-4d6f-8b0e-2c4a6e8f0b19'
/** The grant's Client Operator, as the consent request's `hcpClient` effect names it (`fixtures/hcpApproval.ts`). */
const OPERATOR = 'did:web:labs.example'
const MANAGER = 'did:key:z6MkManagerOfThePhone'
/** The person as the VTA names them to the Management Client: its pairwise subject.id, not the manager DID. */
const SUBJECT = 'urn:vti:hcp:subject:9a8b7c6d5e4f30211203f4e5d6c7b8a99a8b7c6d5e4f30211203f4e5d6c7b8a9'
const PROVIDER = 'did:web:vta.example'
/** The D44 purpose the golden's reads carry, as the VTA sends it. */
const TASK_EXECUTION = 'https://registry.trustoverip.org/dtg/purpose/task-execution/1'
const NAME = 'Notes helper'
const LINK = hcpConnectLink({ clientVid: CLIENT_VID, uuid: UUID })
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)
const id = (key: string) => testIdWithKey(key)
const iso = (ms: number) => new Date(ms).toISOString()

const navigation = () => ({
  navigate: jest.fn(),
  replace: jest.fn(),
  goBack: jest.fn(),
  addListener: jest.fn(() => () => undefined),
})
const screenProps = (nav: ReturnType<typeof navigation>, params?: object) =>
  ({ navigation: nav, route: { key: 'r', name: 'r', params } }) as unknown as { navigation: never; route: never }

/** The Entry a tokenless create answers, as VTI's `entries::entry_json` builds it, with the VTA's subject. */
function createdEntry(write: Record<string, unknown>, at: number) {
  const provenance = (write.record as { provenance: Record<string, unknown> }).provenance
  const client = { id: MANAGER, name: 'Management Client', operator: { id: SUBJECT, name: 'Authorizing Principal' } }
  return {
    schema: write.schema,
    id: 'urn:uuid:5e0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d',
    type: ['ContextEntry'],
    subject: { id: SUBJECT },
    content: write.content,
    assertion: write.assertion,
    classification: write.classification,
    record: {
      status: 'active',
      version: 1,
      provenance: {
        assertedBy: { id: SUBJECT, assurance: 'authenticated' },
        assertedAt: provenance.assertedAt,
        source: provenance.source,
        submittedByClient: client,
        authorizedUnder: MANAGER,
        recordedByProvider: PROVIDER,
        recordedAt: iso(at),
      },
    },
  }
}

/** The person's VTA, as far as the demo reaches it: the consent request, the HCP tasks and the audit log. */
function demoVta(clock: () => number) {
  let approvals: VtiApproval[] = [hcpApproval()]
  const listeners = new Set<() => void>()
  const audit: Record<string, unknown>[] = []
  // Rows as VTI's A9 golden (1cb1ab7f0a) logs them: the client's own acts and the provider's notice outcome are
  // initiated by the context-client; the Management Client's by its DID. A row under a grant names the client as
  // clientOperator; the person's own create (no grant) names the person as authorizingPrincipal (contract item 10).
  const event = (eventType: string, at: number, role: 'context-client' | 'management-client', change = {}) => {
    const row: Record<string, unknown> = {
      eventId: `urn:uuid:00000000-0000-4000-8000-${String(audit.length + 1).padStart(12, '0')}`,
      eventType,
      timestamp: iso(at),
      entryId: null,
      relatedEntryId: null,
      purpose: null,
      purposeDescription: null,
      grantId: GRANT,
      ...change,
    }
    row.participants = {
      initiator: { role, id: role === 'context-client' ? CLIENT_VID : MANAGER },
      ...(row.grantId === null ? { authorizingPrincipal: { id: SUBJECT } } : { clientOperator: { id: CLIENT_VID } }),
      provider: { id: PROVIDER },
    }
    audit.push(row)
  }
  const source: HcpApprovalSource = {
    list: () => approvals,
    subscribe: (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    decide: jest.fn(async (approvalId: string, decision: 'approve' | 'deny') => {
      approvals = approvals.map((a) =>
        a.id === approvalId ? { ...a, status: decision === 'approve' ? 'approved' : 'denied' } : a
      )
      // The VTA issues the grant on approval (HCP 8.1, "Any new grant").
      if (decision === 'approve')
        event(HCP_GRANT_ISSUED_EVENT, clock(), 'context-client', { data: { acr: null, modality: 'task-consent' } })
      listeners.forEach((l) => l())
    }),
  }
  const task = jest.fn(async (type: string, payload: Record<string, unknown>) => {
    expectValid(S[type].request, payload)
    let answer: Record<string, unknown>
    // The whole Entry (VTI demo contract item 9), its subject the VTA's own whatever the create sent.
    if (type === HCP_ENTRIES_CREATE) {
      const entry = createdEntry(payload, clock())
      event('context.created', clock(), 'management-client', {
        grantId: null,
        entryId: entry.id,
        categories: (payload.classification as { categories: string[] }).categories,
      })
      answer = { entry }
    } else if (type === HCP_GRANTS_REVOKE) {
      event('grant.revoked', clock(), 'management-client')
      answer = {}
    } else if (type === HCP_DIRECTIVES_SET) answer = directiveAnswer(payload, DIRECTIVE)
    else if (type === HCP_DISCLOSURES_SUMMARY) answer = summary()
    else if (type === HCP_AUDIT_READ)
      answer = {
        events: audit.filter(
          (e) =>
            (payload.eventType === undefined || e.eventType === payload.eventType) &&
            (payload.from === undefined || Date.parse(e.timestamp as string) >= Date.parse(payload.from as string))
        ),
      }
    else throw Object.assign(new Error('refused'), { name: 'VtiRefusal', code: 'notSupported' })
    expectValid(S[type].response, answer)
    return answer
  })
  // The client's `disclosures/summary` entry (HCP 8.6), as the golden answers it, counted from the log.
  const summary = () => {
    const ofGrant = (t: string) => audit.filter((e) => e.eventType === t && e.grantId === GRANT)
    const reads = ofGrant('context.read')
    if (reads.length === 0) return { clients: [] }
    const at = (e: Record<string, unknown>) => e.timestamp as string
    const told = ofGrant('revocation.notified').find((e) => (e.data as { outcome: string }).outcome === 'delivered')
    const useUntil = reads.flatMap((e) => (e.disclosed as { useUntil: string }[]).map((d) => d.useUntil)).sort()
    return {
      clients: [
        {
          client: {
            id: CLIENT_VID,
            name: 'Agent',
            operator: { id: CLIENT_VID, name: 'Client Operator not configured' },
          },
          categories: [...new Set(reads.flatMap((e) => e.categories as string[]))],
          entries: 1,
          firstAt: at(reads[0]),
          lastAt: at(reads[reads.length - 1]),
          retrievals: reads.length,
          purposes: [TASK_EXECUTION],
          grants: [{ grantId: GRANT, status: ofGrant('grant.revoked').length > 0 ? 'revoked' : 'active' }],
          notification: told ? 'delivered' : 'none',
          usableUntil: told ? at(told) : useUntil[useUntil.length - 1],
        },
      ],
    }
  }
  return { source, task, event }
}

describe('the HCP V0 demo script, on Keyring', () => {
  let now = HELD_AT + 10 * 1000
  const clock = () => now

  beforeEach(() => {
    now = HELD_AT + 10 * 1000
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
  })
  afterEach(() => {
    jest.useRealTimers()
    setHcpEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('scan, number, approve the six effects, details and "Answers on", add "I\'m vegetarian", list, revoke, then "Telling…" and "was told at"', async () => {
    const vta = demoVta(clock)
    const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
    const store = new HcpConnectionStore(agent)
    const ports: HcpPorts = {
      port: { task: vta.task },
      store,
      source: vta.source,
      lockout: { state: async () => ({ locked: false }), recordWrongNumber: async () => ({ locked: false }) },
      session: { getState: () => ({ managerDid: MANAGER }) },
      subjects: hcpSubjectStore(agent, PROVIDER),
      answers: new HcpAnswersStore(agent),
      clock: () => new Date(clock()),
    }
    // On a VTA serving HCP the tab mounts the base list too (283.9): it reads no agent here.
    const services = {
      reconcile: async () => undefined,
      listConnections: async () => [],
      memoryNames: async () => ({}),
      clock: () => clock(),
    } as unknown as ConnectedAgentsServices
    const show = (node: React.ReactElement) =>
      render(
        <BasicAppContext>
          <ConnectedAgentsProvider services={services}>
            <HcpPortsProvider ports={ports}>{node}</HcpPortsProvider>
          </ConnectedAgentsProvider>
        </BasicAppContext>
      )

    // 3. "AI agents" (HCP on): Connect opens the scanner; the scanned link goes to HcpConnect.
    const listNav = navigation()
    const list = show(<AiAgentsScreen {...screenProps(listNav)} />)
    // No agent of either kind yet: the one list says so, with its Connect (the one scanner).
    await waitFor(() => expect(list.getByTestId(id('AgentListNone'))).toBeTruthy())
    fireEvent.press(list.getByTestId(id('AgentListConnect')))
    fireEvent.press(list.getByTestId(id('ConnectScanPaste')))
    fireEvent.changeText(list.getByTestId(id('ConnectScanLink')), LINK)
    fireEvent.press(list.getByTestId(id('ConnectScanLinkContinue')))
    expect(listNav.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: LINK })
    list.unmount()

    // The person names it, and types the number the agent's terminal shows.
    const connectNav = navigation()
    const connect = show(<HcpConnectScreen {...screenProps(connectNav, { link: LINK })} />)
    fireEvent.changeText(connect.getByTestId(id('HcpConnectNameField')), NAME)
    fireEvent.press(connect.getByTestId(id('HcpConnectNameContinue')))
    await waitFor(() => expect(connect.getByTestId(id('ConnectNumberField'))).toBeTruthy())
    fireEvent.changeText(connect.getByTestId(id('ConnectNumberField')), NUMBER)
    fireEvent.press(connect.getByTestId(id('ConnectNumberContinue')))

    // 4. Approve, made simpler: what the agent says it wants, and "Reads:", on the main screen, each in Keyring's words from its detail (none
    // of the VTA's summaries). The grant's end is already past by this phone's real clock (the fixture's day), so no
    // "Until:" line: the term row stays on the main screen in Keyring's words. Details holds the rest, with Keyring's
    // own not-signing-in line.
    await waitFor(() => expect(connect.getByTestId(id('HcpApprove'))).toBeTruthy())
    expect(connect.getAllByTestId(id('HcpApproveRow'))).toHaveLength(1)
    const main = [
      en('ApproveSiteWants', { site: NAME, description: 'tailor its answers' }),
      en('ApproveReads', { what: 'General preferences' }),
      en('ApproveTermEnds', { time: formatAgentTime(Date.parse(GRANT_EXPIRES_AT)) }),
    ]
    main.forEach((line) => expect(connect.getByText(line)).toBeTruthy())
    const folded = [
      en('ApproveRunBy', { operator: 'Example Labs' }),
      en('ApproveKeepMinutes', { n: '10' }),
      en('ApproveFollowsDirectives'),
    ]
    folded.forEach((line) => expect(connect.queryByText(line)).toBeNull())
    fireEvent.press(connect.getByTestId(id('HcpApproveDetailsToggle')))
    expect(connect.getAllByTestId(id('HcpApproveRow'))).toHaveLength(4)
    const worded = [...main, ...folded]
    worded.forEach((line) => expect(connect.getByText(line)).toBeTruthy())
    // The fixture's client summary happens to read as Keyring's own operator line; every other summary is gone.
    ROWS.filter((row) => !worded.includes(row)).forEach((row) => expect(connect.queryByText(row)).toBeNull())
    expect(connect.getByText(en('ApproveNotSignIn'))).toBeTruthy()
    expect(vta.source.decide).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(connect.getByTestId(id('HcpApproveButton')))
    })
    // Only behind the owner's confirmation on the phone (face, fingerprint or passcode).
    expect(confirmOwner).toHaveBeenCalled()
    await waitFor(() =>
      expect(vta.source.decide).toHaveBeenCalledWith(hcpApproval().id, 'approve', undefined, { skipHook: true })
    )
    await waitFor(() => expect(connect.getByTestId(id('ConnectConnected'))).toBeTruthy())
    const recorded = await store.list()
    expect(recorded.map((c) => [c.id, c.name, c.threadId])).toEqual([[CLIENT_VID, NAME, THREAD]])
    // See details opens the new connection's details in place of the connect screen.
    fireEvent.press(connect.getByTestId(id('ConnectSeeDetails')))
    expect(connectNav.replace).toHaveBeenCalledWith(Screens.HcpAgentDetails, { connectionId: CLIENT_VID, name: NAME })
    connect.unmount()

    // Its details: connected, "What <name> remembers" with New memory, "Answers on" (Off), "What it saw" and Revoke.
    // The details read their status at the phone's time: the fixture's day, not today's.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    jest.setSystemTime(now)
    const detailsNav = navigation()
    const details = show(
      <HcpAgentDetailsScreen {...screenProps(detailsNav, { connectionId: CLIENT_VID, name: NAME })} />
    )
    await waitFor(() => expect(details.getByTestId(id('HcpAgentDetails'))).toBeTruthy())
    expect(details.queryByTestId(id('HcpAgentDetailsMemories'))).toBeNull()
    expect(details.getByTestId(id('HcpAgentDetailsRevoke'))).toBeTruthy()
    expect(details.getByTestId(id('HcpAgentDetailsWhatItSaw'))).toBeTruthy()
    await waitFor(() => expect(details.getByTestId(id('HcpAnswersRow'))).toBeTruthy())
    expect(details.getByTestId(id('HcpAnswersSwitch')).props.accessibilityState).toMatchObject({ checked: false })

    // "Answers on": asked first, then one directives/set, a permit for the grant's Client Operator, no accessToken.
    fireEvent.press(details.getByTestId(id('HcpAnswersSwitch')))
    expect(details.getByTestId(id('HcpAnswersSheet'))).toBeTruthy()
    expect(vta.task.mock.calls.filter((c) => c[0] === HCP_DIRECTIVES_SET)).toHaveLength(0)
    await act(async () => {
      fireEvent.press(details.getByTestId(id('HcpAnswersConfirm')))
    })
    await waitFor(() => expect(vta.task.mock.calls.filter((c) => c[0] === HCP_DIRECTIVES_SET)).toHaveLength(1))
    const directive = vta.task.mock.calls.find((c) => c[0] === HCP_DIRECTIVES_SET)![1]
    expect(directive).toMatchObject({ effect: 'permit', operators: [OPERATOR] })
    expect(directive).not.toHaveProperty('accessToken')
    expect(await ports.answers?.read(CLIENT_VID, OPERATOR)).toEqual({ state: 'on' })
    // Set: the sheet closes on its own, and the switch is on.
    await waitFor(() => expect(details.queryByTestId(id('HcpAnswersSheet'))).toBeNull())
    expect(details.getByTestId(id('HcpAnswersSwitch')).props.accessibilityState).toMatchObject({ checked: true })

    // The details no longer draw "What <name> remembers" or "New memory": a note is added from the agents list.
    expect(details.queryByTestId(id('HcpAgentDetailsNewMemory'))).toBeNull()
    details.unmount()

    // 6. "I'm vegetarian": a person-declared general_preferences entry, tokenless. Its subject is not the manager DID:
    // the VTA sets the canonical one and answers it, and Keyring keeps it for the next create.
    const memoryNav = navigation()
    const memory = show(<HcpNewMemoryScreen {...screenProps(memoryNav, { id: CLIENT_VID, name: NAME })} />)
    fireEvent.changeText(memory.getByTestId(id('HcpNewMemoryField')), "I'm vegetarian")
    await act(async () => {
      fireEvent.press(memory.getByTestId(id('HcpNewMemorySave')))
    })
    await waitFor(() => expect(memoryNav.goBack).toHaveBeenCalledTimes(1))
    const created = vta.task.mock.calls.filter((c) => c[0] === HCP_ENTRIES_CREATE)
    expect(created).toHaveLength(1)
    expect(JSON.stringify(created[0][1])).toContain("I'm vegetarian")
    expect(JSON.stringify(created[0][1])).toContain(HCP_MEMORY_CATEGORY)
    expect(JSON.stringify(created[0][1])).not.toContain(MANAGER)
    expect(await ports.subjects?.get(MANAGER)).toBe(SUBJECT)
    expect(created[0][1]).not.toHaveProperty('accessToken')
    memory.unmount()

    // 7. The agent's next answer read it (the VTA logs the read under the grant).
    now += 60 * 1000
    const readAt = now
    vta.event('context.read', now, 'context-client', {
      categories: [HCP_MEMORY_CATEGORY],
      purpose: TASK_EXECUTION,
      data: { categoriesSearched: [HCP_MEMORY_CATEGORY] },
      disclosed: [
        { entryId: 'urn:uuid:5e0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d', version: 1, useUntil: iso(now + 600_000) },
      ],
    })

    // 8. Revoke from the list: "Revoked. Telling…" at once.
    now += 60 * 1000
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    // The list reads its statuses at the phone's time: the fixture's day, not today's.
    jest.setSystemTime(now)
    const list3Nav = navigation()
    const list3 = show(<AiAgentsScreen {...screenProps(list3Nav)} />)
    await waitFor(() => expect(list3.getByTestId(id('HcpAgentRowRevoke'))).toBeTruthy())
    const revokedAt = now
    fireEvent.press(list3.getByTestId(id('HcpAgentRowRevoke')))
    await act(async () => {
      fireEvent.press(list3.getByTestId(id('HcpRevokeConfirm')))
    })
    await waitFor(() => expect(vta.task.mock.calls.filter((c) => c[0] === HCP_GRANTS_REVOKE)).toHaveLength(1))
    expect(vta.task.mock.calls.find((c) => c[0] === HCP_GRANTS_REVOKE)![1]).toEqual({ grantId: GRANT })
    await waitFor(() => expect(list3.queryByTestId(id('HcpRevokeSheet'))).toBeNull())
    await waitFor(() => expect(list3.getByText(en('RevokeTelling', { name: NAME }))).toBeTruthy())

    // 9. The agent is told: the VTA logs the delivered notice (with VTI #2935's attempts and lastUseUntil); the list's
    // poll reads it, by our grant, on its next tick.
    const toldAt = now + 3 * 1000
    vta.event('revocation.notified', toldAt, 'context-client', {
      data: {
        noticeId: 'urn:uuid:6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d',
        outcome: 'delivered',
        attempts: 1,
        lastUseUntil: iso(readAt + 600_000),
      },
    })
    now += 10 * 1000
    await act(async () => {
      jest.advanceTimersByTime(5 * 1000)
    })
    const told = en('RevokeTold', { name: NAME, time: formatAgentTime(toldAt) })
    await waitFor(() => expect(list3.getByText(told)).toBeTruthy())
    expect(list3.queryByText(en('RevokeTelling', { name: NAME }))).toBeNull()

    // The card's "What it saw" carries frame 52's short label; a tap on the card opens its details.
    expect(list3.getByTestId(id('HcpAgentRowWhatItSaw')).props.accessibilityLabel).toBe(`What "${NAME}" read`)
    expect(list3.getByText('What it read')).toBeTruthy()
    fireEvent.press(list3.getByLabelText(`${NAME}, Rooms.AgentBadge, ConnectedAgents.RowMemoryAccess`))
    expect(list3Nav.navigate).toHaveBeenCalledWith(Screens.HcpAgentDetails, { connectionId: CLIENT_VID, name: NAME })
    list3.unmount()

    // The details after the revoke: "Revoked", the told line, and no Revoke, New memory or "Answers on".
    const details2Nav = navigation()
    const details2 = show(
      <HcpAgentDetailsScreen {...screenProps(details2Nav, { connectionId: CLIENT_VID, name: NAME })} />
    )
    await waitFor(() => expect(details2.getByText(told)).toBeTruthy())
    expect(details2.getByText(en('StatusRevoked'))).toBeTruthy()
    expect(details2.queryByTestId(id('HcpAgentDetailsRevoke'))).toBeNull()
    expect(details2.queryByTestId(id('HcpAgentDetailsNewMemory'))).toBeNull()
    expect(details2.queryByTestId(id('HcpAnswersRow'))).toBeNull()

    // 10. "What "Notes helper" read", from its details: the grant's rows newest first, the read by its purpose's label.
    fireEvent.press(details2.getByTestId(id('HcpAgentDetailsWhatItSaw')))
    expect(details2Nav.navigate).toHaveBeenCalledWith(Screens.HcpWhatItSaw, { id: CLIENT_VID, name: NAME })
    details2.unmount()
    const saw = show(<HcpWhatItSawScreen {...screenProps(navigation(), { id: CLIENT_VID, name: NAME })} />)
    await waitFor(() => expect(saw.getAllByTestId(id('HcpWhatItSawRow'))).toHaveLength(4))
    const line = (key: Parameters<typeof hcpWhatItSawText>[0]['key'], ms: number, params = {}) =>
      hcpWhatItSawText({ key, params: { ...params, time: formatAgentTime(ms) } }, 'en')
    expect(saw.getAllByTestId(id('HcpWhatItSawRow')).map((r) => r.props.accessibilityLabel)).toEqual([
      line('WhatItSawTold', toldAt),
      line('WhatItSawRevoked', revokedAt),
      line('WhatItSawRead', readAt, { category: HCP_MEMORY_CATEGORY, purpose: 'taskExecution' }),
      line('WhatItSawConnected', HELD_AT + 10 * 1000),
    ])
    expect(
      saw.getByText('Read your general preferences to do the tasks you ask of it, ' + formatAgentTime(readAt))
    ).toBeTruthy()
    expect(saw.getByTestId(id('HcpWhatItSawSummary'))).toBeTruthy()
    expect(saw.queryByTestId(id('HcpWhatItSawError'))).toBeNull()
    expect(vta.task.mock.calls.filter((c) => c[0] === HCP_DISCLOSURES_SUMMARY).map((c) => c[1])).toEqual([
      { client: CLIENT_VID },
    ])
    saw.unmount()
  })
})
