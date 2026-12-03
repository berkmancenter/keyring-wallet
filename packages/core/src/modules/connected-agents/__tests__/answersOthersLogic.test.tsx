/**
 * fb-P1e: "Answers other people" on the base path (backlog 3, Section A). The record first, then the settings through
 * the control's intent; the hooks gate on `isAgentRoomsEnabled()`. Each case has its control.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setAgentRoomsEnabled } from '../agentRoomsFlag'
import {
  answersOthersOffered,
  OTHERS_HOOK_CHECK_PASSED,
  setAnswersOthers,
  type AnswersOthersPorts,
} from '../answersOthers'
import type { ControlSendResult } from '../chat/control'
import {
  ANSWERS_PENDING_POLL_MS,
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
  useAgentConnection,
  useAnswersOthers,
  useSettingsLocale,
} from '../ConnectedAgentsProvider'
import { agentRecord, FIXTURE_MEMORIES, FIXTURE_NOW } from '../testing/fixtures'
import type { AgentConnection } from '../types'

// Each persona as the person sees it (283.9, `usePersonaNames`), as a fake: Ada's identity by the name joined as.
jest.mock('../usePersonaNames', () => {
  const display = (did: string) => (did === 'did:webvh:persona.example:ada' ? { did, name: 'Ada at work' } : undefined)
  const names = {
    ready: true,
    failed: false,
    displayOf: display,
    displaysOf: (dids: string[]) => dids.map(display).filter(Boolean),
    vtaOf: () => undefined,
  }
  return { usePersonaNames: () => names }
})

const sent = (): ControlSendResult => ({ result: 'sent', id: 'e', settled: 'fenced', envelopeId: 'e' })

function ports(record: AgentConnection | undefined, result: () => ControlSendResult = sent) {
  const byId = new Map(record ? [[record.id, record]] : [])
  const sends: { id: string; locale?: string }[] = []
  const untold: string[] = []
  const order: string[] = []
  const p: AnswersOthersPorts = {
    clock: () => FIXTURE_NOW,
    connections: {
      get: async (id) => byId.get(id),
      update: async (id, change) => {
        order.push('record')
        const current = byId.get(id)
        if (!current) return undefined
        const next = change(current)
        byId.set(id, next)
        return next
      },
    },
    control: {
      sendSettings: async (id, options) => {
        order.push('send')
        sends.push({ id, locale: options?.locale })
        return result()
      },
    },
    locale: () => 'fr',
    untold: (id) => untold.push(id),
  }
  return { p, byId, sends, untold, order }
}

describe('setAnswersOthers', () => {
  it('writes the record first, then sends the settings in the app locale', async () => {
    const s = ports(agentRecord())
    expect(await setAnswersOthers(s.p, agentRecord().id, true)).toEqual({ ok: true, delivery: 'sent' })
    expect(s.order).toEqual(['record', 'send'])
    expect(s.byId.get(agentRecord().id)?.answersOthers).toBe(true)
    expect(s.sends).toEqual([{ id: agentRecord().id, locale: 'fr' }])
  })

  it('is pending when the carrier does not take it; control: sent when it does (above)', async () => {
    const s = ports(agentRecord(), () => ({ result: 'unreachable', reason: 'transport', envelopeId: 'e' }))
    expect(await setAnswersOthers(s.p, agentRecord().id, false)).toEqual({ ok: true, delivery: 'pending' })
  })

  it('is refused, with the record kept, when the agent’s chat refuses the settings', async () => {
    const s = ports(agentRecord(), () => ({ result: 'refused', code: 'e.p.x', envelopeId: 'e' }))
    expect(await setAnswersOthers(s.p, agentRecord().id, true)).toEqual({ ok: true, delivery: 'refused' })
    expect(s.byId.get(agentRecord().id)?.answersOthers).toBe(true)
  })

  it('with the hook check failed, it is not offered; control: passed, it is', () => {
    expect(answersOthersOffered(agentRecord(), FIXTURE_NOW, false)).toBe(false)
    expect(answersOthersOffered(agentRecord(), FIXTURE_NOW, true)).toBe(true)
  })

  it('with no control bound, stores it, notes it untold, and is pending', async () => {
    const s = ports(agentRecord())
    const { control: _control, ...noControl } = s.p
    expect(await setAnswersOthers(noControl, agentRecord().id, true)).toEqual({ ok: true, delivery: 'pending' })
    expect(s.untold).toEqual([agentRecord().id])
    expect(s.byId.get(agentRecord().id)?.answersOthers).toBe(true)
  })

  it('refuses no record and an agent it is not offered for, writing nothing', async () => {
    expect(await setAnswersOthers(ports(undefined).p, 'did:key:z6MkNone', true)).toEqual({
      ok: false,
      code: 'noRecord',
    })
    const revoked = ports(agentRecord({ state: 'revoked' }))
    expect(await setAnswersOthers(revoked.p, agentRecord().id, true)).toEqual({ ok: false, code: 'notOffered' })
    expect(revoked.order).toEqual([])
  })

  it('is offered for an active unexpired agent only, with the hook check passed', () => {
    expect(OTHERS_HOOK_CHECK_PASSED).toBe(true)
    expect(answersOthersOffered(agentRecord(), FIXTURE_NOW)).toBe(true)
    expect(answersOthersOffered(agentRecord({ state: 'revoking' }), FIXTURE_NOW)).toBe(false)
    expect(answersOthersOffered(agentRecord({ expiresAt: new Date(FIXTURE_NOW - 1).toISOString() }), FIXTURE_NOW)).toBe(
      false
    )
    expect(answersOthersOffered(undefined, FIXTURE_NOW)).toBe(false)
  })
})

function fakeServices(options: {
  records: AgentConnection[]
  pending?: boolean | (() => boolean)
  entry?: string[]
  set?: () => Promise<unknown>
}) {
  const sets: { agentId: string; on: boolean }[] = []
  const locales: string[] = []
  const calls: string[] = []
  const services = {
    clock: () => FIXTURE_NOW,
    reconcile: async () => undefined,
    listConnections: async () => {
      calls.push('listConnections')
      return options.records
    },
    memoryNames: async () => FIXTURE_MEMORIES,
    personas: async () => [{ did: 'did:webvh:persona.example:ada', name: 'keyring-mw-ada' }],
    entryContexts: () => options.entry,
    settingsPending: async () =>
      typeof options.pending === 'function' ? options.pending() : (options.pending ?? false),
    setSettingsLocale: async (locale: string) => {
      locales.push(locale)
    },
    actions: {
      setAnswersOthers: async (agentId: string, on: boolean) => {
        sets.push({ agentId, on })
        return options.set ? options.set() : { ok: true, delivery: 'pending' }
      },
    },
  } as unknown as ConnectedAgentsServices
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )
  return { services, wrapper, sets, locales, calls }
}

const on = () => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
}
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe('useAnswersOthers', () => {
  it('reads the value, offers it for an active agent, and says pending until the intent is sent', async () => {
    on()
    const f = fakeServices({ records: [agentRecord({ answersOthers: true })], pending: true })
    const { result } = renderHook(() => useAnswersOthers(agentRecord().id), { wrapper: f.wrapper })
    await waitFor(() => expect(result.current.offered).toBe(true))
    expect(result.current.value).toBe(true)
    expect(result.current.pending).toBe(true)
    // control: once sent, not pending.
    const sentNow = fakeServices({ records: [agentRecord({ answersOthers: true })], pending: false })
    const second = renderHook(() => useAnswersOthers(agentRecord().id), { wrapper: sentNow.wrapper })
    await waitFor(() => expect(second.result.current.offered).toBe(true))
    expect(second.result.current.pending).toBe(false)
  })

  it("set answers 'saved' once the record is written, pending or sent", async () => {
    on()
    const f = fakeServices({ records: [agentRecord()] })
    const { result } = renderHook(() => useAnswersOthers(agentRecord().id), { wrapper: f.wrapper })
    await waitFor(() => expect(result.current.offered).toBe(true))
    let answer: string | undefined
    await act(async () => {
      answer = await result.current.set(true)
    })
    expect(answer).toBe('saved')
    expect(f.sets).toEqual([{ agentId: agentRecord().id, on: true }])
  })

  it("is not offered, reads Off, and set is 'notSaved' asking nothing, with the P1 switch off", async () => {
    const f = fakeServices({ records: [agentRecord({ answersOthers: true })], pending: true })
    const { result } = renderHook(() => useAnswersOthers(agentRecord().id), { wrapper: f.wrapper })
    await act(async () => new Promise((r) => setTimeout(r, 10)))
    expect(result.current).toMatchObject({ value: false, offered: false, pending: false })
    expect(f.calls).toEqual([])
    let answer: string | undefined
    await act(async () => {
      answer = await result.current.set(true)
    })
    expect(answer).toBe('notSaved')
    expect(f.sets).toEqual([])
  })

  it.each([
    ['refused as not offered', async () => ({ ok: false, code: 'notOffered' })],
    ['a store write that throws', async () => Promise.reject(new Error('store'))],
  ])("set is 'notSaved' when %s", async (_label, set) => {
    on()
    const f = fakeServices({ records: [agentRecord()], set })
    const { result } = renderHook(() => useAnswersOthers(agentRecord().id), { wrapper: f.wrapper })
    await waitFor(() => expect(result.current.offered).toBe(true))
    let answer: string | undefined
    await act(async () => {
      answer = await result.current.set(true)
    })
    expect(answer).toBe('notSaved')
  })

  it('stops saying pending once the repair has sent it, asked again while it waits', async () => {
    on()
    jest.useFakeTimers()
    try {
      let pending = true
      const f = fakeServices({ records: [agentRecord()], pending: () => pending })
      const { result } = renderHook(() => useAnswersOthers(agentRecord().id), { wrapper: f.wrapper })
      await act(async () => undefined)
      await act(async () => undefined)
      expect(result.current.pending).toBe(true)
      pending = false
      await act(async () => {
        jest.advanceTimersByTime(ANSWERS_PENDING_POLL_MS)
      })
      await act(async () => undefined)
      expect(result.current.pending).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('useAgentConnection: persona and actNames (fb-P1e)', () => {
  const PERSONA_CONTEXT = 'persona-ctx-ada'
  const added = agentRecord({
    rooms: [
      {
        roomId: 'room-book-club',
        hostDid: 'did:web:host',
        name: 'Book club',
        tier: 'open',
        addedAt: new Date(FIXTURE_NOW).toISOString(),
        personaDid: 'did:webvh:persona.example:ada',
        personaContext: PERSONA_CONTEXT,
      },
    ],
  })

  it("after an add: persona names the persona, and actNames includes its context by the persona's name", async () => {
    on()
    const f = fakeServices({
      records: [added],
      entry: ['keyring-memory-educat1on', 'keyring-memory-hea1thcar', PERSONA_CONTEXT, 'unnamed-ctx'],
    })
    const { result } = renderHook(() => useAgentConnection(added.id), { wrapper: f.wrapper })
    await waitFor(() => expect(result.current.persona).toBe('Ada at work'))
    // A context with no name is left out, never shown by its id.
    expect(result.current.actNames).toEqual(['Education', 'Healthcare', 'Ada at work'])
    expect(result.current.rooms).toEqual([{ roomId: 'room-book-club', name: 'Book club' }])
  })

  it('control: before an add, persona is absent and actNames has no persona context', async () => {
    on()
    const f = fakeServices({ records: [agentRecord()], entry: ['keyring-memory-educat1on', PERSONA_CONTEXT] })
    const { result } = renderHook(() => useAgentConnection(agentRecord().id), { wrapper: f.wrapper })
    await waitFor(() => expect(result.current.actNames).toEqual(['Education']))
    expect(result.current.persona).toBeUndefined()
    expect(result.current.rooms).toEqual([])
  })

  it('answers none of them with the P1 switch off', async () => {
    const f = fakeServices({ records: [added], entry: [PERSONA_CONTEXT] })
    const { result } = renderHook(() => useAgentConnection(added.id), { wrapper: f.wrapper })
    await act(async () => new Promise((r) => setTimeout(r, 10)))
    expect(result.current.persona).toBeUndefined()
    expect(result.current.actNames).toEqual([])
  })
})

describe('useSettingsLocale', () => {
  it('sends the locale on a language change; control: nothing with the P1 switch off', async () => {
    const f = fakeServices({ records: [] })
    const hook = renderHook(({ language }: { language: string }) => useSettingsLocale(f.services, language), {
      initialProps: { language: 'en' },
    })
    expect(f.locales).toEqual([])
    on()
    hook.rerender({ language: 'fr-CA' })
    await act(async () => undefined)
    expect(f.locales).toEqual(['fr'])
    // A second change, with the switch on, goes too; the same language again does not.
    hook.rerender({ language: 'pt-BR' })
    await act(async () => undefined)
    hook.rerender({ language: 'pt-PT' })
    await act(async () => undefined)
    expect(f.locales).toEqual(['fr', 'pt-br'])
  })
})
