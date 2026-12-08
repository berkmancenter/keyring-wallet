/**
 * Agent connect, the pieces the 7.7 screens share (plan §6; the UI/UX canvas, D41): the agent's contact card and its
 * token, the status chip, the memory picker and the memory-access notice; and the ConnectedAgents.* words in en, fr
 * and pt-br, with the proposals the plan does not have yet listed in PROPOSED_COPY.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import React from 'react'
import { StyleSheet } from 'react-native'
import { container } from 'tsyringe'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { TOKENS } from '../../../container-api'
import { MainContainer } from '../../../container-impl'
import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import { testIdWithKey } from '../../../utils/testable'
import AgentContactCard from '../components/AgentContactCard'
import { AGENT_STATUSES, AgentStatusChip } from '../components/AgentStatusChip'
import MemoryAccessNotice from '../components/MemoryAccessNotice'
import MemoryPicker, { CreateMemoryResult, PickerMemory } from '../components/MemoryPicker'
import { NO_ROOM_FORMS, PROPOSED_COPY, SETTLED_ELSEWHERE } from '../proposedCopy'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

type Strings = Record<string, string>
const EN = (en as unknown as { ConnectedAgents: Strings }).ConnectedAgents
const FR = (fr as unknown as { ConnectedAgents: Strings }).ConnectedAgents
const PT = (ptBr as unknown as { ConnectedAgents: Strings }).ConnectedAgents
const placeholders = (text: string) => (text.match(/{{\s*\w+\s*}}/g) ?? []).map((p) => p.replace(/\s/g, '')).sort()

/**
 * A locale's own plural forms beside en's: `_many`, for a plural en has (its `_other`), in a locale whose CLDR rules
 * have that category. English has only `one` and `other`, so it never carries one; fr and pt need it for whole
 * millions, or i18next falls back to the English line.
 */
const ownPluralForms = (strings: Strings, locale: string) =>
  Object.keys(strings).filter(
    (key) =>
      key.endsWith('_many') &&
      `${key.slice(0, -5)}_other` in EN &&
      new Intl.PluralRules(locale).resolvedOptions().pluralCategories.includes('many')
  )

describe('ConnectedAgents words', () => {
  it('has every key in fr and pt-br, with the same placeholders, and nothing else but their own plural forms', () => {
    expect(Object.keys(EN).length).toBeGreaterThan(90)
    for (const [locale, other] of [
      ['fr', FR],
      ['pt-BR', PT],
    ] as const) {
      const own = ownPluralForms(other, locale)
      expect(
        Object.keys(other)
          .filter((key) => !own.includes(key))
          .sort()
      ).toEqual(Object.keys(EN).sort())
      for (const key of Object.keys(EN)) {
        expect([key, placeholders(other[key])]).toEqual([key, placeholders(EN[key])])
        expect(other[key].trim()).not.toBe('')
      }
      for (const key of own) {
        expect([key, placeholders(other[key])]).toEqual([key, placeholders(EN[`${key.slice(0, -5)}_other`])])
        expect(other[key].trim()).not.toBe('')
      }
    }
  })

  // control: a _many form is the locale's own only where its rules have `many`; English, which has none, may not.
  it('control: takes a _many form as its own in fr and pt-BR, never in en', () => {
    const many = { MentionedYouIn_many: EN.MentionedYouIn_other }
    expect(ownPluralForms(many, 'fr')).toEqual(['MentionedYouIn_many'])
    expect(ownPluralForms(many, 'pt-BR')).toEqual(['MentionedYouIn_many'])
    expect(ownPluralForms(many, 'en')).toEqual([])
    expect(ownPluralForms({ Nothing_many: 'x' }, 'fr')).toEqual([])
  })

  /**
   * The plurals with a {{count}} that a fr or pt-BR `_many` lacks or that differs from the locale's own `_other` (whole
   * millions are `many` there; without the key i18next falls back to the English line).
   */
  const missingMany = (strings: Strings) =>
    Object.keys(EN)
      .filter((key) => key.endsWith('_other') && placeholders(EN[key]).includes('{{count}}'))
      .map((key) => key.slice(0, -6))
      .filter((base) => strings[`${base}_many`] !== strings[`${base}_other`])

  it('gives every count plural a _many in fr and pt-br, with the words of its _other', () => {
    expect(missingMany(FR)).toEqual([])
    expect(missingMany(PT)).toEqual([])
  })

  // control: the check finds a dropped _many, and one whose words differ from the _other.
  it('control: finds a count plural without its _many, or with other words', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { FailLocked_many: _dropped, ...withoutOne } = FR
    expect(missingMany(withoutOne)).toEqual(['FailLocked'])
    expect(missingMany({ ...PT, MemoryCount_many: PT.MemoryCount_one })).toEqual(['MemoryCount'])
  })

  // The plan's §6 is the source: a string it quotes is settled, one it does not is a proposal (or a no-room cut of a
  // settled one). Derived, not kept by hand, so the list cannot drift from the plan in either direction.
  const PLAN = readFileSync(path.resolve(__dirname, '../../../../../../docs/plans/agent-connect-plan.md'), 'utf8')
  const SECTION_6 = PLAN.slice(PLAN.indexOf('\n## 6. UX'), PLAN.indexOf('\n## 7. Steps'))
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // "{{name}}" in a locale string is "<name>" (or "<n>", "<time>") in the plan's prose, and "{{name}}" itself in its
  // key list, which quotes the i18n strings as they are written.
  const asPlan = (text: string) =>
    text
      .split(/{{\s*\w+\s*}}/)
      .map(escape)
      .join('(?:<[^>"]+>|\\{\\{\\s*\\w+\\s*\\}\\})')
  // The plan's prose names i18next's {{count}} "<n>"; every other placeholder keeps its name. Measured over §6: "n" is
  // the only name that differs.
  // An entry is a measured fact about the plan, not an exemption: a new one needs the same enumeration (every settled
  // string's slot names against §6's), and a test below fails any entry no settled string needs.
  const PLAN_NAME_ALIAS: Readonly<Record<string, string>> = { n: 'count' }
  const placeholderNames = (text: string) => [...text.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1])
  /**
   * Quoted in `section` with the same words AND the same placeholder names in the same order (after the alias), so a
   * string whose plan line has "<time>" where it has "{{name}}" does not read as settled.
   */
  const quotedIn = (section: string, text: string, alias: Readonly<Record<string, string>> = PLAN_NAME_ALIAS) => {
    const names = placeholderNames(text)
    const capture = text
      .split(/{{\s*\w+\s*}}/)
      .map(escape)
      .join('(?:<([^>"]+)>|\\{\\{\\s*(\\w+)\\s*\\}\\})')
    return [...section.matchAll(new RegExp(`"${capture}"`, 'g'))].some((m) => {
      const found = names.map((_, i) => m[1 + 2 * i] ?? m[2 + 2 * i])
      return found.every((name, i) => (alias[name] ?? name) === names[i])
    })
  }
  const quotedIn6 = (text: string) => quotedIn(SECTION_6, text)
  const partOf6 = (text: string) => new RegExp(asPlan(text)).test(SECTION_6)
  // A plural's "_one" stands or falls with its "_other", which is the form the plan quotes.
  const settled = (key: string) => quotedIn6(EN[key.endsWith('_one') ? `${key.slice(0, -4)}_other` : key])

  it('reads the plan: §6 is found and quotes the words it is known to quote', () => {
    expect(SECTION_6.length).toBeGreaterThan(10000)
    expect(settled('ApproveOwnTerminal')).toBe(true)
    // Control: a proposal's words are not in §6, and a key word-for-word in §6 inside a longer string is not "quoted".
    // The control's subject is a string still proposed. Guarded first, so the day none is left (or this one settles)
    // the failure is here and says so ("Received array" without it), not a confusing one below: repoint it then.
    expect(Object.keys(PROPOSED_COPY)).toContain('NoVtaTitle')
    expect(settled('NoVtaTitle')).toBe(false)
    // Control that never runs out: a sentence the plan does not say is not settled, and a settled key reads true.
    expect(settled('SeeDetails')).toBe(true)
    expect(quotedIn6('Keyring never says this sentence anywhere.')).toBe(false)
    expect(quotedIn6('It will be able to read and change it.')).toBe(false)
  })

  it('binds placeholder names, not only words: a plan line with another placeholder name does not settle a string', () => {
    // §6 quotes "Connected until <time>": the same words with a different name are not that line.
    expect(quotedIn6(EN.ConnectedUntil)).toBe(true)
    expect(quotedIn6('Connected until {{owner}}')).toBe(false)
    // The one alias: the prose's "<n>" is i18next's {{count}}.
    expect(quotedIn6(EN.MemoryCountRose)).toBe(true)
    expect(quotedIn6('Up {{total}} since you last looked.')).toBe(false)
  })

  it('keeps no alias that no settled string needs', () => {
    const unneeded = Object.keys(PLAN_NAME_ALIAS).filter((planName) => {
      const without = Object.fromEntries(Object.entries(PLAN_NAME_ALIAS).filter(([k]) => k !== planName))
      // Needed: some string is quoted in §6 with the full map and not without this entry.
      return !Object.values(EN).some((text) => quotedIn(SECTION_6, text) && !quotedIn(SECTION_6, text, without))
    })
    expect(unneeded).toEqual([])
  })

  // "only" and "read" in the three languages.
  const ONLY_OR_READ = /only|read|\blit\b|\blire\b|seulement|uniquement|lecture|só lê|\bler\b|apenas|somente|leitura/i
  // 283.20: nobody has measured whether a tool with memory access can write, so nothing says it can only read. And base
  // agents end too until they are kept, so a Memory access agent is not the "temporary" one.
  it('the memory access words never say it can only read, nor call it the temporary kind', () => {
    for (const words of [EN, FR, PT])
      for (const key of ['ScanNeedsCommunity'] as const) {
        expect(words[key]).not.toMatch(ONLY_OR_READ)
        expect(words[key]).not.toMatch(/tempor/i)
      }
    expect(EN.ScanNeedsCommunity).toMatch(/ Memory access works without one\.$/)
  })

  it.each(['only', 'reads', 'lit', 'lire', 'seulement', 'uniquement', 'só lê', 'ler', 'apenas', 'somente'])(
    'CONTROL: "%s" would fail it',
    (word) => expect(`Memory access ${word} what you approved.`).toMatch(ONLY_OR_READ)
  )

  it('CONTROL: the words it replaced would fail both', () => {
    const before = 'Temporary access only reads what you approved for a tool, until the time shown.'
    expect(before).toMatch(/only|read/i)
    expect(before).toMatch(/tempor/i)
  })

  it('carries no words that are neither in the plan nor listed as a proposal', () => {
    const unlisted = Object.keys(EN).filter(
      (key) => !settled(key) && !(key in PROPOSED_COPY) && !(key in NO_ROOM_FORMS) && !(key in SETTLED_ELSEWHERE)
    )
    expect(unlisted).toEqual([])
  })

  it('lists no proposal the plan has since settled, and none it does not carry', () => {
    for (const key of Object.keys(PROPOSED_COPY)) expect([key, key in EN, settled(key)]).toEqual([key, true, false])
  })

  it('finds each string settled elsewhere quoted in the section it names, and not in §6', () => {
    // A section runs from its "### 3.15" heading to the next heading.
    const section = (number: string) => {
      const start = PLAN.indexOf(`\n### ${number.replace('§', '')} `)
      return start < 0 ? '' : PLAN.slice(start, PLAN.indexOf('\n#', start + 1))
    }
    for (const [key, where] of Object.entries(SETTLED_ELSEWHERE)) {
      const quoted = quotedIn(section(where), EN[key])
      expect([key, where, quoted, settled(key), key in PROPOSED_COPY]).toEqual([key, where, true, false, false])
    }
    // Control: the section reader finds §3.15 and not a string it lacks.
    expect(section('§3.15')).toContain('Memories: a fixed set per agent')
    expect(new RegExp(`"${asPlan(EN.SeeDetails)}"`).test(section('§3.15'))).toBe(false)
  })

  it('keeps each no-room form a cut of a §6 string', () => {
    for (const key of Object.keys(NO_ROOM_FORMS))
      expect([key, settled(key), partOf6(EN[key])]).toEqual([key, false, true])
  })

  // Global flag: use it with matchAll only, which clones it. A .test() or .exec() on this shared regex would start
  // from the last match's index and silently miss.
  const REACHES_MODULE = /(?:from|require\(|import\()\s*['"]([^'"]*connected-agents(?:\/[^'"]*)?)['"]/g
  it('finds every way a file can reach the module, so the next test cannot pass by missing one', () => {
    const found = (text: string) => [...text.matchAll(REACHES_MODULE)].map((m) => m[1])
    expect(found(`import x from '../connected-agents/components/AgentMark'`)).toEqual([
      '../connected-agents/components/AgentMark',
    ])
    expect(found(`import x from '../connected-agents'`)).toEqual(['../connected-agents'])
    expect(found(`const x = require("../../connected-agents/pairing")`)).toEqual(['../../connected-agents/pairing'])
    expect(found(`const x = await import('../connected-agents/screens/ApproveView')`)).toEqual([
      '../connected-agents/screens/ApproveView',
    ])
    // Control: a name that only starts the same is not the module.
    expect(found(`import x from '../connected-agents-old/thing'`)).toEqual([])
  })

  it('is reachable from nowhere yet: only the container and the flag reach into the module', () => {
    // Until the screens are wired (S2 onwards), the proposed words cannot show: no screen, navigator or hook outside
    // the module imports it, and only the container names the agent card's token.
    const src = path.resolve(__dirname, '../../..')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name)
        if (statSync(full).isDirectory()) {
          if (name !== '__tests__' && full !== path.join(src, 'modules', 'connected-agents')) walk(full)
        } else if (/\.tsx?$/.test(name)) files.push(full)
      }
    }
    walk(src)
    const reaches = files.flatMap((file) =>
      // A static import, a require() and a dynamic import(), of a file in the module or of the module as a whole.
      [...readFileSync(file, 'utf8').matchAll(REACHES_MODULE)].map(
        (m) => `${path.relative(src, file)} -> ${m[1].replace(/^.*connected-agents\/?/, '') || '(index)'}`
      )
    )
    expect(reaches.sort()).toEqual([
      // 283.7: an agent's reply is named by its record and opens its chat; nothing is shown with the switch off.
      'components/InAppMessageNotifier.tsx -> agentConnectFlag',
      'components/InAppMessageNotifier.tsx -> chat/chatIdentity',
      'components/InAppMessageNotifier.tsx -> store',
      'container-impl.ts -> components/AgentContactCard',
      // The Developer screen's VTA line (Diagnostics) reads the administered VTA and the kept HCP answer. Read only,
      // no words, and it starts no check.
      'index.ts -> ConnectedAgentsRoot',
      'index.ts -> agentConnectFlag',
      // P1's rooms switch (agentRoomsFlag.ts), exported for the Developer screen's "Agents in rooms (P1)" row (B3-Z):
      // a switch, like agentConnectFlag, with no words.
      'index.ts -> agentRoomsFlag',
      // D63 pairing's switch (d63Flag.ts), exported for its Developer row: a switch, like the two above, with no words.
      'index.ts -> d63Flag',
      'index.ts -> hcp/hcpFlag',
      'index.ts -> hcp/hcpServed',
      // The room reads steps' switch (roomReadsFlag.ts), exported for its Developer row: a switch, with no words.
      'index.ts -> roomReadsFlag',
      // T1's add flow (backlog 3, Section B): fb's room hooks in, the views out; mounted by RoomInfo behind the switch.
      // Room reads R5a: the add flow's room list write, behind its own switch (roomReadsFlag.ts), which has no words.
      'modules/rooms/components/AddAgentFlow.tsx -> roomReadsFlag',
      'modules/rooms/components/AddAgentFlow.tsx -> rooms/hooks',
      // Room reads R6: "Posts it was shown here", drawn only where the reads port has readLog (switch on).
      'modules/rooms/components/AddAgentFlow.tsx -> screens/RoomReadLogView',
      'modules/rooms/components/AddAgentFlow.tsx -> screens/WhatItRemembersSheet',
      // Room reads R6: the member's opt-out toggle in Room info, behind roomReadsFlag (the port is absent with it off).
      'modules/rooms/components/AgentContextOptOut.tsx -> components/agentStyle',
      'modules/rooms/components/AgentContextOptOut.tsx -> rooms/roomReadSwitch',
      'modules/rooms/components/AgentPickerSheet.tsx -> components/AgentMark',
      'modules/rooms/components/AgentPickerSheet.tsx -> components/agentStyle',
      'modules/rooms/components/AgentRoomSection.tsx -> components/AgentMark',
      'modules/rooms/components/AgentRoomSheet.tsx -> components/AgentMark',
      'modules/rooms/components/AgentRoomSheet.tsx -> components/agentStyle',
      // 283.7: the line for agents of another persona, in the "+" sheet and room info, in the agents' colours.
      'modules/rooms/components/AgentsElsewhereLine.tsx -> components/agentStyle',
      'modules/rooms/components/AgentsSection.tsx -> components/AgentMark',
      'modules/rooms/components/AgentsSection.tsx -> components/agentStyle',
      'modules/rooms/components/ComposerMoreSheet.tsx -> components/agentStyle',
      'modules/rooms/components/MentionSuggestions.tsx -> components/AgentMark',
      'modules/rooms/components/MentionSuggestions.tsx -> components/agentStyle',
      // Room reads R6: the governance's ceiling setting in Room info, behind roomReadsFlag and a room-record port.
      'modules/rooms/components/RoomAgentReadsCeiling.tsx -> components/agentStyle',
      'modules/rooms/components/RoomAgentReadsCeiling.tsx -> rooms/roomReads',
      // T4: the identity sheet asks useAgentIdentity, and the members tab draws the Agents section, behind the switch.
      'modules/rooms/components/RoomIdentitySheet.tsx -> ConnectedAgentsProvider',
      'modules/rooms/components/RoomIdentitySheet.tsx -> agentRoomsFlag',
      'modules/rooms/components/RoomIdentitySheet.tsx -> components/AnswersOthersRow',
      'modules/rooms/components/RoomIdentitySheet.tsx -> rooms/hooks',
      'modules/rooms/components/RoomIdentitySheet.tsx -> screens/AgentIdentityBody',
      'modules/rooms/components/RoomIdentitySheet.tsx -> screens/AnswersOthersConfirmSheet',
      'modules/rooms/components/RoomMembersTab.tsx -> agentRoomsFlag',
      // T6GD-RSA4: the Messages row's preview names the owner's own agent by its Keyring name, as the room does.
      'modules/rooms/components/RoomMessageRow.tsx -> rooms/ownAgentNames',
      // T6GD-RSA4: the room's member names call the owner's own agent by its Keyring name, from the phone's own
      // record. Read only, no words.
      // Room reads R5: the owner's read switch in Room info, behind roomReadsFlag (via roomReadSwitch).
      'modules/rooms/components/RoomReadControls.tsx -> components/agentStyle',
      'modules/rooms/components/RoomReadControls.tsx -> rooms/hooks',
      'modules/rooms/components/RoomReadControls.tsx -> rooms/roomReadSwitch',
      'modules/rooms/components/memberWords.tsx -> rooms/ownAgentNames',
      // 283.9 (eb): the room's persona named for the person where room info and the composer draw it, not by its label.
      'modules/rooms/components/roomAgentsNamed.ts -> personaNames',
      'modules/rooms/components/roomAgentsNamed.ts -> rooms/hooks',
      'modules/rooms/components/roomAgentsNamed.ts -> usePersonaNames',
      // P1's mentions and the agent mark (backlog 3, fb-P1d): logic only, no words, each gated on isAgentRoomsEnabled().
      // Room reads R6: the notice record write is refused unless the room reads switch is on.
      'modules/rooms/real/agentRoomsService.ts -> roomReadsFlag',
      'modules/rooms/real/agentRoomsService.ts -> rooms/mentions',
      // Room reads R6: the member opt-out record's kind and members (a leaf module), written and read behind the switch.
      'modules/rooms/real/agentRoomsService.ts -> rooms/roomOptOut',
      'modules/rooms/real/wire.ts -> rooms/roomOptOut',
      'modules/rooms/roomLinks.ts -> agentConnectFlag',
      // T2: Room's composer reads the room hooks only with the switch on.
      'modules/rooms/screens/Room.tsx -> agentRoomsFlag',
      'modules/rooms/screens/Room.tsx -> rooms/hooks',
      // T6GD-RSA4: the reply bar, above the screen's PetnamesProvider, names the owner's own agent the same way.
      'modules/rooms/screens/Room.tsx -> rooms/ownAgentNames',
      'modules/rooms/screens/RoomInfo.tsx -> agentRoomsFlag',
      'modules/rooms/useRoomPosts.ts -> rooms/mentions',
      'modules/rooms/useRoomSend.ts -> rooms/hooks',
      'modules/rooms/useRoomSend.ts -> rooms/mentions',
      // One scan: the one request a site's code brings is held off Requests while "Connect" answers it, matched as
      // the HCP flow matches it (`isHcpApprovalFor`). Read only, no words.
      'modules/trust-tasks/module/scanHeldRequests.ts -> hcp/approvals',
      'modules/trust-tasks/module/scanHeldRequests.ts -> hcp/types',
      'modules/trust-tasks/module/triggerLink.ts -> agentConnectFlag',
      // The link reader takes an agent-connect 0.2 code only while the D63 switch is on, and reads its `_m` with the
      // pairing's own mediator list. No words.
      'modules/trust-tasks/module/triggerLink.ts -> d63Flag',
      'modules/trust-tasks/module/triggerLink.ts -> pairClaim/mediators',
      // A "which VTA?" code that also names an agent builds its HCP connect link, for "Connect an agent".
      'modules/trust-tasks/module/vtaAsk.ts -> hcp/connectLink',
      // The "which VTA?" code reads only while agent connect is on.
      'modules/trust-tasks/module/vtaAskFlow.ts -> agentConnectFlag',
      // A tap on the approvals push opens nothing over a connect under way (`connectInProgress`). No words.
      'modules/trust-tasks/module/vtiLinks.ts -> agentCode',
      'modules/trust-tasks/module/vtiLinks.ts -> agentConnectFlag',
      // My devices marks a row that reads as an AI agent with the same "AI agent" tag (the existing Rooms.AgentBadge
      // string); such a row is there only when the AI agents screen does not offer it. No new words.
      'modules/trust-tasks/screens/DeviceRow.tsx -> components/AgentMark',
      // 7.16's second entrance (backlog 4 part 1): the VTA home's "Your memories" row, drawn only with the P1 switch on.
      'modules/trust-tasks/screens/VtaAgentHome.tsx -> agentRoomsFlag',
      // Your profile (12-05): My VTA's row, only where the VTA serves HCP (the same gate as the AI agents' row).
      'modules/trust-tasks/screens/VtaAgentHome.tsx -> hcp/hcpFlag',
      'modules/trust-tasks/screens/VtaAgentHome.tsx -> hcp/useHcpLane',
      // The "which VTA?" screen goes on to "Connect an agent" only while HCP is on (it is registered only then). Just
      // before, it holds that link's request off Requests for the flow's longest wait. No words.
      'modules/trust-tasks/screens/VtaAsk.tsx -> hcp/approveFlow',
      'modules/trust-tasks/screens/VtaAsk.tsx -> hcp/connectLink',
      'modules/trust-tasks/screens/VtaAsk.tsx -> hcp/hcpFlag',
      // My devices leaves a row to "AI agents" when this phone lists it there (listedAgents.ts): a read of the stored
      // records behind the agent-connect switch, and the list row's own rule for what it offers (`rowActions`, a pure
      // function in the list view's file). No words, and nothing drawn.
      'modules/trust-tasks/screens/VtaDevices.tsx -> listedAgents',
      // A memory-access request in Requests is drawn as a reader's card, in the colours a reader has on Your profile,
      // with the globe or the robot only as a kept connection's own `kind` says (`agentStyle`, constants only). No words.
      'modules/trust-tasks/screens/VtaRequests.tsx -> components/agentStyle',
      // A memory-access request in Requests opens the memory-access approval screen: the connect link that screen
      // finds the request by, written from the request (read, nothing changed). No words.
      'modules/trust-tasks/screens/memoryAccessRequest.ts -> hcp/approvals',
      'modules/trust-tasks/screens/memoryAccessRequest.ts -> hcp/connectLink',
      'modules/trust-tasks/screens/memoryAccessRequest.ts -> hcp/types',
      // A memory-access request from the person's own agent is named as that agent: its verified HCP binding on the
      // agent's record names the requester's key, by the rule the AI agents list joins a reader by (`boundRecordOf`).
      // The records listed through the services, read only, nothing written. No words.
      'modules/trust-tasks/screens/ownAgentReaders.ts -> ConnectedAgentsProvider',
      'modules/trust-tasks/screens/ownAgentReaders.ts -> linked/rows',
      'modules/trust-tasks/screens/ownAgentReaders.ts -> types',
      // A memory-access request in Requests is titled by the name this phone kept for the requester's key at an
      // earlier, number-checked connect, and marked by that connection's `kind`: the HCP store listed, read only, nothing
      // written. No words.
      'modules/trust-tasks/screens/readerNames.ts -> hcp/store',
      'modules/trust-tasks/screens/readerNames.ts -> hcp/types',
      // A memory access request in Requests says what it asks for, as someone asking to read the profile; it reads the
      // request's effects (read, nothing changed).
      'modules/trust-tasks/screens/requestWords.ts -> hcp/approvals',
      'modules/trust-tasks/screens/requestWords.ts -> hcp/types',
      'modules/vrc/screens/ListContacts.tsx -> ConnectedAgentsProvider',
      'modules/vrc/screens/ListContacts.tsx -> ConnectedAgentsRoot',
      'modules/vrc/screens/ListContacts.tsx -> agentConnectFlag',
      'modules/vrc/screens/ListContacts.tsx -> chat/useAgentChat',
      // An agent's chat opens from Contacts, only with agent connect on.
      'navigators/ContactStack.tsx -> agentConnectFlag',
      'navigators/MessageStack.tsx -> agentConnectFlag',
      'navigators/MyAgentStack.tsx -> agentConnectFlag',
      'navigators/MyAgentStack.tsx -> hcp/hcpFlag',
      'navigators/MyAgentStack.tsx -> hcp/screens/useHcpCopy',
      'navigators/MyAgentStack.tsx -> hcp/whatItSaw/view',
      'navigators/SettingStack.tsx -> agentConnectFlag',
      // The tab's name follows agent connect: "AI agents" with it on, "My Agent" with it off.
      'navigators/TabStack.tsx -> agentConnectFlag',
      // Your profile (12-05) under My VTA too, with the HCP screens it opens, registered only with the HCP switch on.
      'navigators/VtaStack.tsx -> hcp/hcpFlag',
      'navigators/VtaStack.tsx -> hcp/screens/useHcpCopy',
      'navigators/VtaStack.tsx -> hcp/whatItSaw/view',
      // IN-1283: a screen a link opened from outside must not close says it is open.
      'navigators/holdingAgentCode.tsx -> agentCodeHooks',
      // The agent screens' root wrapper, moved out of MyAgentStack so VtaStack registers "Your memories" in it too.
      'navigators/inConnectedAgentsRoot.tsx -> ConnectedAgentsRoot',
      // IN-1283: an agent code opened from outside goes to the AI agents tab; a Connect screen says it is open.
      'navigators/outsideAgentCode.ts -> agentCode',
      'navigators/useForgetExpiredAgentCode.ts -> agentCode',
      'navigators/useForgetExpiredAgentCode.ts -> removals',
      // Messages lists the agent chats, inside the root when the switch is on and a VTA is administered (283.5).
      'navigators/withAgentChats.tsx -> ConnectedAgentsRoot',
      'navigators/withAgentChats.tsx -> agentConnectFlag',
      // Sorted by code unit, so an upper-case name comes before `agents/`.
      'screens/Messages.tsx -> agentConnectFlag',
      'screens/Messages.tsx -> chat/messageRows',
      'screens/Settings.tsx -> agentConnectFlag',
      // 283.7: the open agent chat is the active chat, by its connection id, so its replies raise no toast.
      'screens/agents/AgentChatScreen.tsx -> chat/chatIdentity',
      'screens/agents/AgentChatScreen.tsx -> chat/useAgentChat',
      // F3 (run 1 on 283): the stack header's title, and its owner's name.
      'screens/agents/AgentChatScreen.tsx -> components/AgentChatHeaderTitle',
      // An agent's suggested note (plugin #110): its card's "Add" is "Add a note"'s own save, with the HCP lane `hcp`,
      // and a tap on its words opens the bridge's sheet. Nothing is written before the tap.
      'screens/agents/AgentChatScreen.tsx -> hcp/hooks',
      'screens/agents/AgentChatScreen.tsx -> hcp/newMemory',
      'screens/agents/AgentChatScreen.tsx -> hcp/useHcpLane',
      // F3 (run 1 on 283): the owner's name in the header.
      'screens/agents/AgentChatScreen.tsx -> ownerName',
      'screens/agents/AgentChatScreen.tsx -> screens/AddToProfileSheet',
      'screens/agents/AgentChatScreen.tsx -> screens/AgentChatView',
      'screens/agents/AgentDetailsScreen.tsx -> ConnectedAgentsProvider',
      // 283.x (~25 s sheet limit): Keep it connected's and Extend's sheets wait on their act at most that long.
      'screens/agents/AgentDetailsScreen.tsx -> actWait',
      'screens/agents/AgentDetailsScreen.tsx -> actionLine',
      'screens/agents/AgentDetailsScreen.tsx -> actions',
      // T3: the details' P1 lines and "Answers other people", and 7.16's first entrance, the details' "Your
      // memories": all P1, given only with the rooms switch on.
      'screens/agents/AgentDetailsScreen.tsx -> agentRoomsFlag',
      'screens/agents/AgentDetailsScreen.tsx -> chat/useAgentChat',
      'screens/agents/AgentDetailsScreen.tsx -> components/AgentActionNotice',
      'screens/agents/AgentDetailsScreen.tsx -> components/OwnerCheckLine',
      // The agent's own profile access (12-05), only where the VTA serves HCP: the HCP connection its binding joins to
      // it (read from the phone's own records), its end, and "Stop profile access", which ends only that grant through
      // the HCP revoke; a stop not confirmed is said in the HCP revoke's own words.
      'screens/agents/AgentDetailsScreen.tsx -> hcp/hooks',
      'screens/agents/AgentDetailsScreen.tsx -> hcp/screens/useHcpCopy',
      'screens/agents/AgentDetailsScreen.tsx -> hcp/status',
      'screens/agents/AgentDetailsScreen.tsx -> hcp/types',
      'screens/agents/AgentDetailsScreen.tsx -> hcp/useHcpLane',
      'screens/agents/AgentDetailsScreen.tsx -> linked/rows',
      'screens/agents/AgentDetailsScreen.tsx -> memories',
      // F6 (run 1 on 283): "Belongs to"'s name, from the phone's records.
      'screens/agents/AgentDetailsScreen.tsx -> ownerName',
      'screens/agents/AgentDetailsScreen.tsx -> pairing',
      'screens/agents/AgentDetailsScreen.tsx -> removals',
      'screens/agents/AgentDetailsScreen.tsx -> revoke',
      'screens/agents/AgentDetailsScreen.tsx -> screens/AgentDetailsView',
      'screens/agents/AgentDetailsScreen.tsx -> screens/AnswersOthersConfirmSheet',
      'screens/agents/AgentDetailsScreen.tsx -> screens/ChangeMemoriesView',
      'screens/agents/AgentDetailsScreen.tsx -> screens/ExtendSheet',
      'screens/agents/AgentDetailsScreen.tsx -> screens/KeepConnectedSheet',
      'screens/agents/AgentDetailsScreen.tsx -> screens/RevokeAgentSheet',
      'screens/agents/AgentDetailsScreen.tsx -> types',
      'screens/agents/AgentMemoriesScreen.tsx -> ConnectedAgentsProvider',
      'screens/agents/AgentMemoriesScreen.tsx -> screens/DeleteMemorySheet',
      'screens/agents/AgentMemoriesScreen.tsx -> screens/MemoriesListView',
      'screens/agents/AgentNoVta.tsx -> screens/AgentPrerequisiteView',
      'screens/agents/AiAgentsScreen.tsx -> ConnectedAgentsProvider',
      // T3: the list's "Answers other people" line, only with the rooms switch on.
      // IN-1283: what is open says so to a code that arrives meanwhile (agentCode.ts).
      'screens/agents/AiAgentsScreen.tsx -> agentCodeHooks',
      'screens/agents/AiAgentsScreen.tsx -> agentRoomsFlag',
      'screens/agents/AiAgentsScreen.tsx -> answersOthers',
      'screens/agents/AiAgentsScreen.tsx -> components/AgentActionNotice',
      // Your profile (12-05): its row above the list, only where the VTA serves HCP; the readers are listed there.
      'screens/agents/AiAgentsScreen.tsx -> components/YourProfileRow',
      'screens/agents/AiAgentsScreen.tsx -> components/agentStyle',
      // HCP only where the VTA serves it (Alberto, 2026-12-02): the tab asks the lane, not the flag.
      'screens/agents/AiAgentsScreen.tsx -> hcp/useHcpLane',
      // The filled-in pairing command on the connect form and the scan view's paste step, a stopgap until D63
      // (Alberto 12-02): the screens read it with usePairCommand for the row's Share. TODO(D63): remove.
      'screens/agents/AiAgentsScreen.tsx -> pairCommand',
      'screens/agents/AiAgentsScreen.tsx -> removals',
      'screens/agents/AiAgentsScreen.tsx -> screens/AgentListView',
      'screens/agents/AiAgentsScreen.tsx -> screens/ConnectScanView',
      // The Requests row above the AI agents: the tab badge's target.
      'screens/agents/AiAgentsWithRequests.tsx -> components/RequestsWaitingRow',
      'screens/agents/ConnectAgentScreen.tsx -> ConnectedAgentsProvider',
      'screens/agents/ConnectAgentScreen.tsx -> agentCodeHooks',
      'screens/agents/ConnectAgentScreen.tsx -> chat/useAgentChat',
      'screens/agents/ConnectAgentScreen.tsx -> components/AgentActionNotice',
      // The pairing command, as for AiAgentsScreen above. TODO(D63): remove.
      'screens/agents/ConnectAgentScreen.tsx -> pairCommand',
      'screens/agents/ConnectAgentScreen.tsx -> pairing',
      'screens/agents/ConnectAgentScreen.tsx -> removals',
      'screens/agents/ConnectAgentScreen.tsx -> screens/ApproveView',
      'screens/agents/ConnectAgentScreen.tsx -> screens/ConnectAgentForm',
      'screens/agents/ConnectAgentScreen.tsx -> screens/ConnectFailureView',
      'screens/agents/ConnectAgentScreen.tsx -> screens/ConnectNumberView',
      'screens/agents/ConnectAgentScreen.tsx -> screens/ConnectScanView',
      'screens/agents/ConnectAgentScreen.tsx -> screens/ConnectedView',
      // 283.9 (eb): "Acting as" names each persona by the person's name there and its community, never its label.
      'screens/agents/ConnectAgentScreen.tsx -> usePersonaNames',
      // The "Answers other people" row is drawn only when the VTA lists the task it sends (hcp/directives/set/0.1).
      'screens/agents/HcpAgentDetailsScreen.tsx -> hcp/answersOn/directive',
      'screens/agents/HcpAgentDetailsScreen.tsx -> hcp/hooks',
      'screens/agents/HcpAgentDetailsScreen.tsx -> hcp/screens/HcpAgentDetailsView',
      'screens/agents/HcpAgentDetailsScreen.tsx -> hcp/screens/HcpRevokeSheet',
      'screens/agents/HcpAgentDetailsScreen.tsx -> hcp/screens/useHcpCopy',
      'screens/agents/HcpAgentDetailsScreen.tsx -> hcp/status',
      'screens/agents/HcpAgentDetailsScreen.tsx -> hcp/useHcpTaskServed',
      // Opened from Requests, the person's own agent's name is read from its records (`ownAgentReaders.ts`), read only.
      'screens/agents/HcpConnectScreen.tsx -> ConnectedAgentsProvider',
      'screens/agents/HcpConnectScreen.tsx -> agentCodeHooks',
      // The approve's warning folds when this flow's own request is the one a scan holds: found as the flow finds it.
      'screens/agents/HcpConnectScreen.tsx -> hcp/approvals',
      'screens/agents/HcpConnectScreen.tsx -> hcp/connectLink',
      'screens/agents/HcpConnectScreen.tsx -> hcp/hooks',
      'screens/agents/HcpConnectScreen.tsx -> hcp/screens/HcpConnectFlowView',
      // Done's "Connected until": the grant's own end on the stored connection (`hcpGrantEnd`), as the list and details.
      'screens/agents/HcpConnectScreen.tsx -> hcp/status',
      'screens/agents/HcpNewMemoryScreen.tsx -> hcp/hooks',
      'screens/agents/HcpNewMemoryScreen.tsx -> hcp/newMemory',
      'screens/agents/HcpNewMemoryScreen.tsx -> hcp/screens/HcpNewMemoryView',
      'screens/agents/HcpNewMemoryScreen.tsx -> hcp/screens/useHcpCopy',
      'screens/agents/HcpNoticePoll.tsx -> hcp/hooks',
      'screens/agents/HcpWhatItSawScreen.tsx -> hcp/hooks',
      'screens/agents/HcpWhatItSawScreen.tsx -> hcp/screens/HcpWhatItSawView',
      // Q11 piece 2: the linked views over made-up example records, opened only from Developer options. It reads no
      // store and revokes nothing.
      'screens/agents/LinkedAgentsPreviewScreen.tsx -> components/AgentMark',
      'screens/agents/LinkedAgentsPreviewScreen.tsx -> components/agentStyle',
      'screens/agents/LinkedAgentsPreviewScreen.tsx -> linked/examples',
      'screens/agents/LinkedAgentsPreviewScreen.tsx -> linked/rows',
      'screens/agents/LinkedAgentsPreviewScreen.tsx -> linked/screens/LinkedAgentDetailsView',
      'screens/agents/LinkedAgentsPreviewScreen.tsx -> linked/screens/LinkedAgentRow',
      'screens/agents/LinkedAgentsPreviewScreen.tsx -> linked/screens/LinkedRevokeSheet',
      // A memory's items (step 7.31 part 2), and "Add to my profile" (§3.19): drawn only where the VTA serves HCP, and
      // sent only through "Add a note"'s own save; what this phone added this session reads "On your profile". Its
      // "Add a memory", Edit and Delete sheets (step 7.31 part 3).
      'screens/agents/MemoryItemsScreen.tsx -> ConnectedAgentsProvider',
      'screens/agents/MemoryItemsScreen.tsx -> addedToProfile',
      'screens/agents/MemoryItemsScreen.tsx -> hcp/hooks',
      'screens/agents/MemoryItemsScreen.tsx -> hcp/useHcpLane',
      'screens/agents/MemoryItemsScreen.tsx -> memoryItems',
      'screens/agents/MemoryItemsScreen.tsx -> profileNotes',
      'screens/agents/MemoryItemsScreen.tsx -> screens/AddToProfileSheet',
      'screens/agents/MemoryItemsScreen.tsx -> screens/MemoryItemSheets',
      'screens/agents/MemoryItemsScreen.tsx -> screens/MemoryItemsView',
      'screens/agents/MemoryItemsScreen.tsx -> screens/YourProfileView',
      // Your profile (12-05): the person's notes and every HCP reader, with Revoke, What it read and Remove; never as AI
      // agents. The readers' rows say whether each was made through the VTA linked now.
      'screens/agents/YourProfileScreen.tsx -> ConnectedAgentsProvider',
      'screens/agents/YourProfileScreen.tsx -> agentCodeHooks',
      'screens/agents/YourProfileScreen.tsx -> components/MemoryAccessRow',
      'screens/agents/YourProfileScreen.tsx -> hcp/hooks',
      'screens/agents/YourProfileScreen.tsx -> hcp/screens/HcpRevokeSheet',
      'screens/agents/YourProfileScreen.tsx -> hcp/screens/useHcpCopy',
      'screens/agents/YourProfileScreen.tsx -> hcp/status',
      'screens/agents/YourProfileScreen.tsx -> hcp/types',
      // An AI agent's own grant, which its signed binding joins to it (`isJoinedToAgent`), is shown on that agent's row
      // and details, not listed again as a reader. The agent-connect records are read, never written.
      'screens/agents/YourProfileScreen.tsx -> linked/rows',
      // Your profile's note deletes (12-05): the logic and hook, and the question asked first.
      'screens/agents/YourProfileScreen.tsx -> profileNoteDelete',
      'screens/agents/YourProfileScreen.tsx -> revoke',
      'screens/agents/YourProfileScreen.tsx -> screens/ProfileNoteDeleteSheet',
      'screens/agents/YourProfileScreen.tsx -> screens/YourProfileView',
      'screens/agents/YourProfileScreen.tsx -> types',
      // 283.9 (eb): a room's persona held by another VTA, named as the picker names one.
      'screens/agents/actingAsOtherVta.ts -> personaNames',
      // The owner's confirmation helper, in its own file since #1327: it answers with the line's type and words.
      'screens/agents/askOwner.ts -> components/OwnerCheckLine',
      // 283.9: one Connect for both kinds of agent; the code decides the path.
      'screens/agents/connectRoute.ts -> agentCode',
      'screens/agents/connectRoute.ts -> hcp/connectLink',
      // IN-1283: the tab opens Connect with such a code, and the main scanner and the paste hand it over.
      'screens/agents/useAgentCodeArrival.ts -> ConnectedAgentsRoot',
      'screens/agents/useAgentCodeArrival.ts -> agentCode',
      'screens/agents/useAgentCodeArrival.ts -> hcp/hcpServed',
      'screens/agents/useAgentCodeArrival.ts -> hcp/useHcpLane',
      'utils/helpers.ts -> agentCode',
    ])
    const namesToken = files
      .filter((file) => readFileSync(file, 'utf8').includes('COMPONENT_AGENT_CONTACT_CARD'))
      .map((file) => path.relative(src, file))
    expect(namesToken.sort()).toEqual([
      'container-api.ts',
      'container-impl.ts',
      'modules/vrc/screens/ListContacts.tsx',
      'screens/Messages.tsx',
      'types/agent-contact-card.ts',
    ])
  })

  it('keeps the plan copy rules: no "instant", "encrypted", "private" or "no trace" (§6, §7.10)', () => {
    const banned = /\binstant|\bencrypt|\bprivate\b|\bno trace\b/i
    const hits = Object.entries(EN).filter(([, text]) => banned.test(text))
    expect(hits).toEqual([])
    // Control: the pattern does bite.
    expect(banned.test('Revoking is instant.')).toBe(true)
  })

  it("never offers to try again when the owner's VTA holds a create for approval, in any language", () => {
    // A retry fails the same way until the owner's rule changes, so these words must not suggest one (#1060 finding
    // 20). The control: each pattern does match the transient failure, which may well work on a retry.
    const retry: Array<[string, Strings, RegExp]> = [
      ['en', EN, /try again/i],
      ['fr', FR, /réessa/i],
      ['pt-br', PT, /tente de novo|tentar de novo|tente novamente/i],
    ]
    for (const [lang, words, pattern] of retry) {
      expect([lang, pattern.test(words.MemoryHeldForApproval)]).toEqual([lang, false])
      expect([lang, pattern.test(words.MemoryCreateFailed)]).toEqual([lang, true])
    }
  })

  it('carries the §6 words for the number step in both forms, picked by the digit count', () => {
    expect(EN.NumberBodyTwoDigits).toBe('Type the two digits your terminal shows. You get one try.')
    expect(EN.NumberBodyFourDigits).toBe('Type the four digits your terminal shows. You get one try.')
  })
})

describe('AgentContactCard', () => {
  it('is the token the container registers', () => {
    const main = new MainContainer(container.createChildContainer()).init()
    expect(main.resolve(TOKENS.COMPONENT_AGENT_CONTACT_CARD)).toBe(AgentContactCard)
  })

  it('draws the name, the mark, "Your AI agent", a dashed edge and no badge, and says "AI agent" aloud', () => {
    const onPress = jest.fn()
    const tree = show(<AgentContactCard name="Notes helper" onPress={onPress} />)
    const card = tree.getByTestId(id('AgentContactCard'))
    expect(tree.getByText('Notes helper')).toBeTruthy()
    expect(tree.getByText('Rooms.AgentBadge')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.YourAgent')).toBeTruthy()
    expect(card.props.accessibilityLabel).toContain('Rooms.AgentBadge')
    expect(StyleSheet.flatten(card.props.style).borderStyle).toBe('dashed')
    expect(tree.queryByTestId('WitnessVerifiedBadge')).toBeNull()
    expect(tree.queryByTestId(id('ContactAvatarImage'))).toBeNull()
    fireEvent.press(card)
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('takes a second line in place of "Your AI agent"', () => {
    const tree = show(<AgentContactCard name="Notes helper" subtitle="See you at nine" onPress={jest.fn()} />)
    expect(tree.getByText('See you at nine')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.YourAgent')).toBeNull()
  })

  // 283.14 (Alberto's phone): in Messages an agent's new message gave its row no time and no unread look, while people
  // and rooms had both. The card now takes both, drawn as a person's Messages row draws them.
  // control: dropping the bold, the count or the spoken count from the card fails this.
  it('in Messages: the time, and while unread the name and line in bold, the count, and the count read aloud', () => {
    const tree = show(
      <AgentContactCard name="Notes helper" subtitle="Done." time="10:42" unread={3} onPress={jest.fn()} />
    )
    const card = tree.getByTestId(id('AgentContactCard'))
    expect(tree.getByText('10:42')).toBeTruthy()
    expect(tree.getByText('3')).toBeTruthy()
    expect(StyleSheet.flatten(tree.getByText('Notes helper').props.style).fontFamily).toBe('SourceSans3-Bold')
    expect(StyleSheet.flatten(tree.getByText('Done.').props.style).fontFamily).toBe('SourceSans3-Bold')
    expect(card.props.accessibilityLabel).toBe('Notes helper, Rooms.AgentBadge, Done., 10:42, MessagesList.Unread')
    tree.rerender(
      <BasicAppContext>
        <AgentContactCard name="Notes helper" subtitle="Done." time="10:42" unread={120} onPress={jest.fn()} />
      </BasicAppContext>
    )
    expect(tree.getByText('99+')).toBeTruthy()
  })

  it('in Messages, read: the time, no count and nothing bold', () => {
    const tree = show(
      <AgentContactCard name="Notes helper" subtitle="Done." time="10:42" unread={0} onPress={jest.fn()} />
    )
    expect(tree.getByText('10:42')).toBeTruthy()
    expect(tree.queryByText('0')).toBeNull()
    expect(StyleSheet.flatten(tree.getByText('Notes helper').props.style).fontFamily).toBe('SourceSans3-Regular')
    expect(tree.getByTestId(id('AgentContactCard')).props.accessibilityLabel).toBe(
      'Notes helper, Rooms.AgentBadge, Done., 10:42'
    )
  })

  // control: the contacts row passes neither, and is drawn and read aloud exactly as before 283.14.
  it('control: in the contacts list, no time and no count, and the same spoken label as before', () => {
    const tree = show(<AgentContactCard name="Notes helper" onPress={jest.fn()} />)
    expect(tree.getByTestId(id('AgentContactCard')).props.accessibilityLabel).toBe(
      'Notes helper, Rooms.AgentBadge, ConnectedAgents.YourAgent'
    )
    expect(StyleSheet.flatten(tree.getByText('Notes helper').props.style).fontFamily).toBe('SourceSans3-Regular')
    expect(tree.queryByText(/^(\d+|99\+)$/)).toBeNull()
  })
})

describe('AgentStatusChip', () => {
  it('says each of the eight statuses in words', () => {
    const words = AGENT_STATUSES.map((status) => {
      const tree = show(
        status === 'connectedUntil' ? (
          <AgentStatusChip status={status} until="14:30" />
        ) : (
          <AgentStatusChip status={status} />
        )
      )
      return tree.getByTestId(id('AgentStatusChip')).props.accessibilityLabel
    })
    expect(words).toEqual([
      'ConnectedAgents.StatusConnected',
      'ConnectedAgents.ConnectedUntil',
      'ConnectedAgents.StatusUnreachable',
      'ConnectedAgents.StatusExpired',
      'ConnectedAgents.StatusAccessEnded',
      'ConnectedAgents.StatusNotFinished',
      'ConnectedAgents.StatusRevokeNotConfirmed',
      'ConnectedAgents.StatusRevoked',
    ])
  })

  it('says a temporary agent with its end time, and cannot be drawn without it', () => {
    // CI's "Type check (ratchet)" type-checks this file (packages/core/tsconfig.ratchet.json adds the tests back), so
    // the directive below is evaluated there: if the props ever allowed a missing time, it would be unused, and fail.
    // @ts-expect-error: "Connected" alone is a persistent agent's status, so connectedUntil requires `until`.
    const missing = <AgentStatusChip status="connectedUntil" />
    expect(missing).toBeTruthy()
    const tree = show(<AgentStatusChip status="connectedUntil" until="14:30" />)
    expect(tree.getByText('ConnectedAgents.ConnectedUntil')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.StatusConnected')).toBeNull()
  })
})

describe('MemoryPicker', () => {
  const MEMORIES: PickerMemory[] = [
    { id: 'keyring-memory-aaaa', name: 'Education', containsOthers: false },
    { id: 'keyring-memory-bbbb', name: 'Healthcare', containsOthers: false },
    { id: 'keyring-memory-cccc', name: 'Work', containsOthers: true },
  ]

  const Harness: React.FC<{ onCreate: (name: string) => Promise<CreateMemoryResult>; start?: string[] }> = ({
    onCreate,
    start = [],
  }) => {
    const [selected, setSelected] = React.useState<string[]>(start)
    const [memories, setMemories] = React.useState(MEMORIES)
    return (
      <MemoryPicker
        memories={memories}
        selected={selected}
        onToggle={(memoryId) =>
          setSelected((s) => (s.includes(memoryId) ? s.filter((x) => x !== memoryId) : [...s, memoryId]))
        }
        onCreate={async (name) => {
          const result = await onCreate(name)
          if (result.ok) setMemories((m) => [...m, result.memory])
          return result
        }}
      />
    )
  }

  const rows = (tree: ReturnType<typeof show>) => tree.getAllByTestId(id('MemoryPickerRow'))

  it('shows each memory by name as a checkbox and toggles it; nothing picked is allowed', () => {
    const tree = show(<Harness onCreate={jest.fn()} start={['keyring-memory-aaaa']} />)
    expect(rows(tree).map((r) => [r.props.accessibilityLabel, r.props.accessibilityState.checked])).toEqual([
      ['Education', true],
      ['Healthcare', false],
      ['Work, ConnectedAgents.ContainsOtherMemories', false],
    ])
    fireEvent.press(rows(tree)[0])
    expect(rows(tree)[0].props.accessibilityState.checked).toBe(false)
    expect(tree.queryByText(/keyring-memory-/)).toBeNull()
  })

  it('greys a memory that contains others and does not let it be picked', () => {
    const tree = show(<Harness onCreate={jest.fn()} />)
    const work = rows(tree)[2]
    expect(work.props.accessibilityState.disabled).toBe(true)
    fireEvent.press(work)
    expect(rows(tree)[2].props.accessibilityState.checked).toBe(false)
    // Control: a plain memory does get picked by the same press.
    fireEvent.press(rows(tree)[1])
    expect(rows(tree)[1].props.accessibilityState.checked).toBe(true)
  })

  it('creates a memory from "New memory" and picks it', async () => {
    const onCreate = jest.fn(
      async (name: string): Promise<CreateMemoryResult> => ({
        ok: true,
        memory: { id: 'keyring-memory-dddd', name, containsOthers: false },
      })
    )
    const tree = show(<Harness onCreate={onCreate} />)
    expect(tree.queryByTestId(id('MemoryPickerName'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    const create = tree.getByTestId(id('MemoryPickerCreate'))
    expect(create.props.accessibilityState.disabled).toBe(true)
    fireEvent.changeText(tree.getByTestId(id('MemoryPickerName')), '  Housing ')
    fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
    // Settle the create's own promise inside act before looking: the picker closes the name field only after it
    // resolves, and a bare waitFor (1 s by default) timed out once on a loaded CI runner (#1127, part 2/4).
    expect(onCreate).toHaveBeenCalledTimes(1)
    await act(async () => {
      await onCreate.mock.results[0].value
    })
    await waitFor(() => expect(tree.queryByTestId(id('MemoryPickerName'))).toBeNull())
    expect(onCreate).toHaveBeenCalledWith('Housing')
    const housing = rows(tree).find((r) => r.props.accessibilityLabel === 'Housing')
    expect(housing?.props.accessibilityState.checked).toBe(true)
  })

  // With nothing listed yet, only a spinner was drawn (or an empty list). "New memory" waits for the list, which the
  // picker's own check of a name needs.
  it('while the memories are listed, shows a spinner and "New memory", which cannot be pressed', () => {
    const picker = (loading: boolean) => (
      <MemoryPicker
        memories={loading ? [] : MEMORIES}
        loading={loading}
        selected={[]}
        onToggle={jest.fn()}
        onCreate={jest.fn()}
      />
    )
    const tree = show(picker(true))
    expect(tree.getByTestId(id('MemoryPickerLoading'))).toBeTruthy()
    expect(tree.queryAllByTestId(id('MemoryPickerRow'))).toHaveLength(0)
    expect(tree.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(true)
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    expect(tree.queryByTestId(id('MemoryPickerName'))).toBeNull()
  })

  it('once listed, has no spinner, and "New memory" opens its name field', () => {
    const tree = show(<Harness onCreate={jest.fn()} />)
    expect(tree.queryByTestId(id('MemoryPickerLoading'))).toBeNull()
    expect(tree.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(false)
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    expect(tree.getByTestId(id('MemoryPickerName'))).toBeTruthy()
  })

  it('when the memories could not be listed, says so and offers "Try again"; "New memory" cannot be pressed', () => {
    const onTryAgain = jest.fn()
    const tree = show(
      <MemoryPicker
        memories={[]}
        failed
        onTryAgain={onTryAgain}
        selected={[]}
        onToggle={jest.fn()}
        onCreate={jest.fn()}
      />
    )
    expect(tree.getByText('ConnectedAgents.MemoriesLoadFailed')).toBeTruthy()
    expect(tree.queryByTestId(id('MemoryPickerLoading'))).toBeNull()
    expect(tree.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(true)
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    expect(tree.queryByTestId(id('MemoryPickerName'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('MemoriesTryAgain')))
    expect(onTryAgain).toHaveBeenCalledTimes(1)
  })

  it('a name being typed when the list is read again cannot be created until it is read', () => {
    const onCreate = jest.fn()
    const picker = (loading: boolean) => (
      <MemoryPicker memories={[]} loading={loading} selected={[]} onToggle={jest.fn()} onCreate={onCreate} />
    )
    const tree = show(picker(false))
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    fireEvent.changeText(tree.getByTestId(id('MemoryPickerName')), 'Housing')
    tree.rerender(<BasicAppContext>{picker(true)}</BasicAppContext>)
    expect(tree.getByTestId(id('MemoryPickerName')).props.value).toBe('Housing')
    fireEvent(tree.getByTestId(id('MemoryPickerName')), 'submitEditing')
    fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
    expect(onCreate).not.toHaveBeenCalled()
    tree.rerender(<BasicAppContext>{picker(false)}</BasicAppContext>)
    fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
    expect(onCreate).toHaveBeenCalledWith('Housing')
  })

  it('refuses a name already taken without asking the VTA', async () => {
    const onCreate = jest.fn()
    const tree = show(<Harness onCreate={onCreate} />)
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    fireEvent.changeText(tree.getByTestId(id('MemoryPickerName')), 'Healthcare')
    fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
    expect(tree.getByText('ConnectedAgents.MemoryNameTaken')).toBeTruthy()
    expect(onCreate).not.toHaveBeenCalled()
  })

  it.each([
    [
      'the logic says the name is taken',
      { ok: false, code: 'duplicateName' } as const,
      'ConnectedAgents.MemoryNameTaken',
    ],
    ['the logic says it failed', { ok: false, code: 'failed' } as const, 'ConnectedAgents.MemoryCreateFailed'],
    [
      "the owner's VTA holds a create for approval",
      { ok: false, code: 'heldForApproval' } as const,
      'ConnectedAgents.MemoryHeldForApproval',
    ],
  ])('says why when %s, and creates nothing', async (_, result, words) => {
    const tree = show(<Harness onCreate={async () => result} />)
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    fireEvent.changeText(tree.getByTestId(id('MemoryPickerName')), 'Housing')
    fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
    await waitFor(() => expect(tree.getByText(words)).toBeTruthy())
    expect(rows(tree)).toHaveLength(3)
  })

  it('says it failed when the create throws', async () => {
    const tree = show(<Harness onCreate={() => Promise.reject(new Error('offline'))} />)
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    fireEvent.changeText(tree.getByTestId(id('MemoryPickerName')), 'Housing')
    fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
    await waitFor(() => expect(tree.getByText('ConnectedAgents.MemoryCreateFailed')).toBeTruthy())
  })
})

describe('MemoryAccessNotice', () => {
  const EDU = { id: 'keyring-memory-aaaa', name: 'Education' }
  const HEALTH = { id: 'keyring-memory-bbbb', name: 'Healthcare' }

  it('draws nothing when the entry matches', () => {
    const tree = show(<MemoryAccessNotice extra={[]} missing={[]} onRestore={jest.fn()} />)
    expect(tree.queryByTestId(id('MemoryAccessNotice'))).toBeNull()
  })

  it('says its access changed when the entry names more, with Restore', () => {
    const onRestore = jest.fn()
    const tree = show(<MemoryAccessNotice extra={[EDU]} missing={[]} onRestore={onRestore} />)
    expect(tree.getByText('ConnectedAgents.MemoryAccessChanged')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.MemoryAccessChangedLine')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.LostAccessTo')).toBeNull()
    fireEvent.press(tree.getByTestId(id('MemoryAccessRestore')))
    expect(onRestore).toHaveBeenCalledTimes(1)
    // Revoke is step 7.10's: no button until it is passed in.
    expect(tree.queryByTestId(id('MemoryAccessRevoke'))).toBeNull()
  })

  it('says "Lost access to" when the entry names fewer', () => {
    const tree = show(<MemoryAccessNotice extra={[]} missing={[HEALTH]} onRevoke={jest.fn()} />)
    expect(tree.getByText('ConnectedAgents.LostAccessTo')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.MemoryAccessChanged')).toBeNull()
    expect(tree.getByTestId(id('MemoryAccessRevoke'))).toBeTruthy()
  })

  it('leaves the buttons off the list row', () => {
    const tree = show(<MemoryAccessNotice extra={[EDU]} missing={[]} onRestore={jest.fn()} compact />)
    expect(tree.getByText('ConnectedAgents.MemoryAccessChanged')).toBeTruthy()
    expect(tree.queryByTestId(id('MemoryAccessRestore'))).toBeNull()
  })
})
