/**
 * What a request card says about who asks and what for (Alberto's approval
 * loop on al-signer, 10-06: "Someone asks your agent to run
 * vta/contexts/create/1.0", and "Keyring couldn't tell what this would do").
 */
import { fireEvent, render, within } from '@testing-library/react-native'
import i18n from 'i18next'
import React from 'react'
import { StyleSheet } from 'react-native'

import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { ColorPalette } from '../../../theme'
import { testIdWithKey } from '../../../utils/testable'
import { VtaAgentController } from '../module/vtaAgent'
import { ApprovalDetails } from '../screens/ApprovalDetails'
import {
  expiryWords,
  requestLine,
  requesterName,
  TASK_THINGS,
  TASK_WORDS,
  taskPath,
  taskWords,
} from '../screens/requestWords'
import { hcpApproval, hcpEffects } from '../../connected-agents/hcp/__tests__/fixtures/hcpApproval'
import { HCP_GRANTS_REQUEST } from '../../connected-agents/hcp/types'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const SPEC = 'https://trusttasks.org/spec/'
const PHONE = 'did:peer:2.phone'
const COMPUTER = 'did:key:z6MkComputer'

describe('the words', () => {
  beforeAll(async () => {
    await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
  })
  const t = i18n.t.bind(i18n)

  it('names the common tasks in plain words, and only those', () => {
    expect(taskPath(`${SPEC}vta/contexts/create/1.0`)).toBe('vta/contexts/create')
    expect(taskWords(`${SPEC}vta/contexts/create/1.0`, t)).toBe('create a context (a group of identities)')
    expect(taskWords(`${SPEC}acl/grant/0.2`, t)).toBe('give a device access to your agent')
    expect(taskWords(`${SPEC}vta/something/new/0.1`, t)).toBeUndefined()
  })

  it('puts the rest together from what the task does and what to', () => {
    expect(taskWords(`${SPEC}vta/contexts/get/1.0`, t)).toBe('look at its contexts')
    expect(taskWords(`${SPEC}keys/list/0.1`, t)).toBe('look at its keys')
    expect(taskWords(`${SPEC}keys/rename/0.1`, t)).toBe('change its keys')
    expect(taskWords(`${SPEC}keys/sign/0.1`, t)).toBe('sign with its keys')
    expect(taskWords(`${SPEC}acl/show/0.1`, t)).toBe('look at who can use it')
    expect(taskWords(`${SPEC}config/patch/0.1`, t)).toBe('change its settings')
    expect(taskWords(`${SPEC}did-management/did/publish/0.1`, t)).toBe('add to its identities (DIDs)')
    expect(taskWords(`${SPEC}vta/seeds/rotate/1.0`, t)).toBe('change its key seeds')
    expect(taskWords(`${SPEC}persona/attribute/delete/0.1`, t)).toBe('remove from your identity details')
    // A word Keyring does not know for the action: no guess.
    expect(taskWords(`${SPEC}keys/frobnicate/0.1`, t)).toBeUndefined()
  })

  it('names who asked: this phone, a device by its name on My devices, a key by its kind — never the DID', () => {
    const context = {
      managerDid: PHONE,
      knownDevices: {
        [COMPUTER]: { did: COMPUTER, label: 'al-mac', isThisPhone: false },
        'did:key:z6MkPlugin': { did: 'did:key:z6MkPlugin', displayName: 'Work laptop', isThisPhone: false },
      },
    }
    expect(requesterName(PHONE, context, t)).toBe('This phone')
    expect(requesterName(COMPUTER, context, t)).toBe('al-mac')
    expect(requesterName('did:key:z6MkPlugin', context, t)).toBe('Work laptop')
    expect(requesterName('did:key:z6MkUnseen', context, t)).toBe('A computer or other app')
    for (const did of [PHONE, COMPUTER, 'did:key:z6MkUnseen'])
      expect(requesterName(did, context, t)).not.toMatch(/did:/)
  })

  it('says the request in one sentence, falling back to the task name for one without words', () => {
    const context = { knownDevices: { [COMPUTER]: { did: COMPUTER, label: 'al-mac', isThisPhone: false } } }
    expect(requestLine({ requester: COMPUTER, taskType: `${SPEC}vta/contexts/create/1.0` }, context, t)).toBe(
      'al-mac asks your agent to create a context (a group of identities)'
    )
    // Never the task's URI in the sentence (10-06: "…to run vta/contexts/get/1.0").
    const unknown = requestLine({ requester: COMPUTER, taskType: `${SPEC}vta/something/new/0.1` }, context, t)
    expect(unknown).toBe("al-mac asks your agent to do something Keyring can't describe yet.")
    expect(unknown).not.toMatch(/vta\//)
  })

  it('exist in every language', () => {
    for (const words of [en, fr, ptBr]) {
      const requests = words.Requests as Record<string, unknown>
      for (const key of Object.values(TASK_WORDS)) expect(typeof requests[key.replace('Requests.', '')]).toBe('string')
      for (const key of Object.values(TASK_THINGS)) expect(typeof requests[key.replace('Requests.', '')]).toBe('string')
      for (const key of ['VerbSee', 'VerbAdd', 'VerbRemove', 'VerbChange', 'VerbUse', 'AsksSomething', 'TaskName'])
        expect(requests[key]).toEqual(expect.any(String))
      for (const key of [
        'ThisPhone',
        'AsksTo',
        'TaskDoes',
        'About',
        'ApproveIfYouStartedIt',
        'ShowFullCode',
        'HideFullCode',
        'FullCodeHint',
        'FullCodeLabel',
      ])
        expect(typeof requests[key]).toBe('string')
    }
  })
})

describe('a memory access request', () => {
  beforeAll(async () => {
    await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
  })
  const t = i18n.t.bind(i18n)
  const context = {}

  it('is said as someone asking to read the profile, never by the name the agent gives itself, nor as a site', () => {
    expect(requestLine(hcpApproval(), context, t)).toBe('Someone asks to read your profile')
    expect(requestLine(hcpApproval(), context, t)).not.toContain('hcp-cli')
    expect(requestLine(hcpApproval(), context, t)).not.toMatch(/site|agent/i)
  })

  it('never says the "Agent …" name the VTA gives a requester', () => {
    const effects = hcpEffects().map((e) =>
      e.kind === 'hcpClient' ? { ...e, detail: { ...(e.detail as object), name: 'Agent …GJAZ8PEB' } } : e
    )
    const line = requestLine(hcpApproval({ effects }), context, t)
    expect(line).toBe('Someone asks to read your profile')
    expect(line).not.toMatch(/Agent|GJAZ8PEB/)
  })

  it('CONTROL: with no name to read, it is said as any other request', () => {
    expect(requestLine(hcpApproval({ effects: [] }), context, t)).toBe(
      "A computer or other app asks your agent to do something Keyring can't describe yet."
    )
  })

  it('exists in every language, the minutes with their count', () => {
    for (const words of [en, fr, ptBr]) {
      const requests = words.Requests as Record<string, string>
      for (const key of [
        'Heading',
        'WaitingHeading',
        'SomeoneAsksToReadProfile',
        'NamedAsksToReadProfile',
        'ExpiresSoon',
        'StateFailed',
      ])
        expect(typeof requests[key]).toBe('string')
      expect(typeof requests.StateExpired).toBe('string')
      expect(requests.ExpiresInMinutes_one).toContain('{{count}}')
      expect(requests.ExpiresInMinutes_other).toContain('{{count}}')
      // The old wording, with the agent's own name, is gone from every language.
      expect(requests.AsksForMemoryAccess).toBeUndefined()
    }
  })
})

describe('when a waiting request expires', () => {
  beforeAll(async () => {
    await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
  })
  const t = i18n.t.bind(i18n)
  const NOW = Date.parse('2026-12-06T18:50:00Z')
  const at = (ms: number) => new Date(NOW + ms).toISOString()
  const clock = (iso: string) => `at ${iso.slice(11, 16)}`

  it('is said in minutes from now within the hour', () => {
    expect(expiryWords(at(4 * 60 * 1000 + 30 * 1000), NOW, t, clock)).toBe('Expires in 4 min')
    expect(expiryWords(at(60 * 1000), NOW, t, clock)).toBe('Expires in 1 min')
    expect(expiryWords(at(59 * 60 * 1000), NOW, t, clock)).toBe('Expires in 59 min')
  })

  it('in its last minute, as less than a minute', () => {
    expect(expiryWords(at(30 * 1000), NOW, t, clock)).toBe('Expires in less than a minute')
  })

  it('control: an hour or more off, and a time that does not read, as the time it expires', () => {
    expect(expiryWords(at(60 * 60 * 1000), NOW, t, clock)).toBe('Expires at 19:50')
    expect(expiryWords(at(3 * 24 * 60 * 60 * 1000), NOW, t, clock)).toBe('Expires at 18:50')
    expect(expiryWords('not-a-time', NOW, t, (iso) => iso)).toBe('Expires not-a-time')
  })
})

describe('what approving would do, when the agent did not say', () => {
  const approval = {
    matchCode: '0af466',
    payloadDigest: 'zQmP5QwFGQirRyDYDwAtFoKdEEhF7zFHVhWbeWhepszs3Qm',
    taskType: `${SPEC}vta/contexts/create/1.0`,
    subject: 'keyring-demo',
  }

  it("a task Keyring knows: says what it is, in words that say they are Keyring's, and the subject", () => {
    const tree = render(
      <BasicAppContext>
        <ApprovalDetails approval={approval} />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('ApprovalTaskDoes'))).toHaveTextContent(/Requests\.TaskDoes/)
    expect(tree.getByTestId(testIdWithKey('ApprovalSubject'))).toHaveTextContent(/Requests\.About/)
    expect(tree.getByTestId(testIdWithKey('ApprovalOutcomeUnknown'))).toHaveTextContent(
      /Requests\.ApproveIfYouStartedIt/
    )
  })

  it('a memory-access request can be approved only on the memory-access approval screen: no line here says when to approve it (control: the row above)', () => {
    const tree = render(
      <BasicAppContext>
        <ApprovalDetails approval={{ ...approval, taskType: HCP_GRANTS_REQUEST }} />
      </BasicAppContext>
    )
    expect(tree.queryByTestId(testIdWithKey('ApprovalOutcomeUnknown'))).toBeNull()
    expect(tree.queryByText(/ApproveIfYouStartedIt|ApprovalOutcomeUnknown|ForAgentApproveIf/)).toBeNull()
    // Still shows the code to compare.
    expect(tree.getByTestId(testIdWithKey('ApprovalMatchCode'))).toHaveTextContent('0af466')
  })

  it('a memory-access request for an agent this phone stopped approving for says only that it can be declined, as before (control: the rule change that removes this phone)', () => {
    const stopped = { agentDid: 'did:webvh:sams-agent.example', asker: 'Sam', stopAsked: true as const }
    const changeApprovers = render(
      <BasicAppContext>
        <ApprovalDetails approval={{ ...approval, taskType: `${SPEC}policy/upsert/0.3`, forAgent: stopped }} />
      </BasicAppContext>
    )
    const memory = render(
      <BasicAppContext>
        <ApprovalDetails approval={{ ...approval, taskType: HCP_GRANTS_REQUEST, forAgent: stopped }} />
      </BasicAppContext>
    )
    expect(memory.queryByText(/ForAgentAfterStopRemoval/)).toBeNull()
    expect(memory.getByText(/ForAgentAfterStop/)).toBeTruthy()
    // Control: the rule change that removes this phone may still be approved here, and says so.
    expect(changeApprovers.getByText(/ForAgentAfterStopRemoval/)).toBeTruthy()
  })

  it("for someone else's agent: their agent and their intent, and no screen of theirs to compare the code with (control: the row above)", () => {
    // The lab run, 11-10: Jordan's card for Sam's agent said "Your agent didn't describe it", "Approve only if you
    // started this yourself" and "check the screen that asked shows this code", none of it true for Jordan.
    const forSam = { ...approval, forAgent: { agentDid: 'did:webvh:sams-agent.example', asker: 'Sam' } }
    const tree = render(
      <BasicAppContext>
        <ApprovalDetails approval={forSam} />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('ApprovalTaskDoes'))).toHaveTextContent(/Requests\.ForAgentTaskDoes/)
    expect(tree.getByTestId(testIdWithKey('ApprovalOutcomeUnknown'))).toHaveTextContent(/Requests\.ForAgentApproveIf/)
    expect(tree.getByTestId(testIdWithKey('ApprovalMatchCodeLabel'))).toHaveTextContent(/Requests\.ForAgentMatchCode/)
    expect(tree.getByTestId(testIdWithKey('ApprovalMatchCode'))).toHaveTextContent('0af466')
    const unknown = render(
      <BasicAppContext>
        <ApprovalDetails approval={{ ...forSam, taskType: `${SPEC}vta/something/new/0.1` }} />
      </BasicAppContext>
    )
    expect(unknown.getByTestId(testIdWithKey('ApprovalOutcomeUnknown'))).toHaveTextContent(
      /Requests\.ForAgentOutcomeUnknown/
    )
    // This phone's own agent: the words as they were.
    const own = render(
      <BasicAppContext>
        <ApprovalDetails approval={approval} />
      </BasicAppContext>
    )
    expect(own.getByTestId(testIdWithKey('ApprovalMatchCodeLabel'))).toHaveTextContent(/MyAgent\.ApprovalMatchCode/)
  })

  it("for someone else's agent, in the real English words: every line names the asker, none shows a {{placeholder}} (control: the row above)", async () => {
    // a6's K1 lab run, 11-13: Jordan's card for Sam's agent read "{{asker}}'s phone shows the same code:". The jest
    // mock's t returns the bare key and drops its options, so the row above could not see a missing name.
    await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const reactI18next = require('react-i18next')
    const spy = jest.spyOn(reactI18next, 'useTranslation').mockReturnValue({ t: i18n.t.bind(i18n), i18n } as never)
    try {
      const forSam = { ...approval, forAgent: { agentDid: 'did:webvh:sams-agent.example', asker: 'Sam' } }
      const tree = render(
        <BasicAppContext>
          <ApprovalDetails approval={forSam} />
        </BasicAppContext>
      )
      expect(tree.getByTestId(testIdWithKey('ApprovalMatchCodeLabel'))).toHaveTextContent(
        "Sam's phone shows the same code:"
      )
      for (const id of ['ApprovalTaskDoes', 'ApprovalOutcomeUnknown', 'ApprovalMatchCodeLabel'])
        expect(tree.getByTestId(testIdWithKey(id))).not.toHaveTextContent(/\{\{|\}\}/)
    } finally {
      spy.mockRestore()
    }
  })

  it('a task it does not know: as before', () => {
    const tree = render(
      <BasicAppContext>
        <ApprovalDetails approval={{ ...approval, taskType: `${SPEC}vta/something/new/0.1`, subject: undefined }} />
      </BasicAppContext>
    )
    expect(tree.queryByTestId(testIdWithKey('ApprovalTaskDoes'))).toBeNull()
    expect(tree.getByTestId(testIdWithKey('ApprovalOutcomeUnknown'))).toHaveTextContent(
      /MyAgent\.ApprovalOutcomeUnknown/
    )
  })

  it('a subject that is a DID is not shown (#12)', () => {
    const tree = render(
      <BasicAppContext>
        <ApprovalDetails approval={{ ...approval, subject: 'did:webvh:QmX:host:p' }} />
      </BasicAppContext>
    )
    expect(tree.queryByTestId(testIdWithKey('ApprovalSubject'))).toBeNull()
  })

  it('the full digest is behind a toggle under the code, for a tool that prints the whole of it', () => {
    const tree = render(
      <BasicAppContext>
        <ApprovalDetails approval={approval} />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('ApprovalMatchCode'))).toHaveTextContent('0af466')
    expect(tree.queryByTestId(testIdWithKey('ApprovalDigest'))).toBeNull()
    // IN-323: a tool that prints the whole digest showed a code that looked unrelated to this one; the screen says so.
    expect(tree.getByTestId(testIdWithKey('ApprovalFullCodeHint'))).toHaveTextContent('Requests.FullCodeHint')
    fireEvent.press(tree.getByTestId(testIdWithKey('ApprovalDigestToggle')))
    expect(tree.getByTestId(testIdWithKey('ApprovalDigest'))).toHaveTextContent(approval.payloadDigest)
  })

  // IN-333: the toggle read as a caption, and a tester opened Details below it and took the DID for the code.
  it('the toggle looks pressable, and the code it shows is labelled apart from Details', () => {
    const tree = render(
      <BasicAppContext>
        <ApprovalDetails approval={approval} />
      </BasicAppContext>
    )
    const toggle = tree.getByTestId(testIdWithKey('ApprovalDigestToggle'))
    expect(StyleSheet.flatten(toggle.props.style).minHeight).toBeGreaterThanOrEqual(44)
    const words = within(toggle).getByText('Requests.ShowFullCode')
    expect(StyleSheet.flatten(words.props.style).color).toBe(ColorPalette.brand.link)
    expect(tree.UNSAFE_getAllByProps({ name: 'chevron-down', color: ColorPalette.brand.link })).toHaveLength(1)
    fireEvent.press(toggle)
    expect(tree.UNSAFE_getAllByProps({ name: 'chevron-up', color: ColorPalette.brand.link })).toHaveLength(1)
    const shown = tree.getByTestId(testIdWithKey('ApprovalFullCode'))
    expect(shown).toHaveTextContent(/Requests\.FullCodeLabel/)
    expect(within(shown).getByTestId(testIdWithKey('ApprovalDigest'))).toHaveTextContent(approval.payloadDigest)
    expect(StyleSheet.flatten(shown.props.style).borderLeftColor).toBe(ColorPalette.brand.link)
  })
})

describe('the devices a request card can name', () => {
  it('are kept from each read of the device list', () => {
    const vta = new VtaAgentController()
    ;(vta as unknown as { rememberDevices(d: object[]): void }).rememberDevices([
      { did: COMPUTER, label: 'al-mac', isThisPhone: false, source: 'aclOnly' },
      { did: PHONE, displayName: 'iPhone', isThisPhone: true, source: 'registered' },
    ])
    expect(vta.getState().knownDevices).toEqual({
      [COMPUTER]: { did: COMPUTER, label: 'al-mac', isThisPhone: false },
      [PHONE]: { did: PHONE, displayName: 'iPhone', isThisPhone: true },
    })
  })
})
