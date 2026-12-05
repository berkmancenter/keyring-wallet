/**
 * The note deletes' logic (`profileNoteDelete.ts`): the intent is written before the withdraw and completed after it,
 * nothing is sent when it cannot be written, only an ok withdraw is a delete, and many go one at a time, in order. And
 * the "Delete all" title's plural forms, read through a real i18next over the en strings.
 */
import i18next from 'i18next'

import en from '../../../localization/en/en.json'
import { MemoryNoteDeleteIntents, withdrawNote, withdrawNotes } from '../profileNoteDelete'

const deleted = { ok: true as const, value: { status: 'deleted' as const } }

describe('withdrawNote', () => {
  it('writes the intent, then sends, then completes the record', async () => {
    const log: string[] = []
    const intents = new MemoryNoteDeleteIntents()
    const store = {
      put: async (entryId: string, at: string) => {
        log.push(`intent ${entryId} ${at}`)
        await intents.put(entryId, at)
      },
      complete: async (entryId: string, done: boolean) => {
        log.push(`complete ${entryId} ${done}`)
        await intents.complete(entryId, done)
      },
      get: (entryId: string) => intents.get(entryId),
    }
    const withdraw = jest.fn(async (entryId: string) => {
      log.push(`withdraw ${entryId} ${intents.get(entryId)?.state}`)
      return deleted
    })
    const clock = () => new Date('2026-12-05T10:00:00.000Z')
    expect(await withdrawNote({ withdraw, intents: store, clock }, 'urn:uuid:a')).toBe(true)
    expect(log).toEqual([
      'intent urn:uuid:a 2026-12-05T10:00:00.000Z',
      // The record is there, sending, when the withdraw goes.
      'withdraw urn:uuid:a sending',
      'complete urn:uuid:a true',
    ])
    expect(intents.get('urn:uuid:a')).toEqual({
      entryId: 'urn:uuid:a',
      at: '2026-12-05T10:00:00.000Z',
      state: 'deleted',
    })
  })

  it('sends nothing when the intent cannot be written', async () => {
    const withdraw = jest.fn(async () => deleted)
    const intents = {
      put: jest.fn(async () => {
        throw new Error('storage')
      }),
      complete: jest.fn(async () => undefined),
      get: () => undefined,
    }
    expect(await withdrawNote({ withdraw, intents }, 'urn:uuid:a')).toBe(false)
    expect(withdraw).not.toHaveBeenCalled()
    expect(intents.complete).not.toHaveBeenCalled()
  })

  it.each([
    ['a refusal', async () => ({ ok: false as const, kind: 'notAvailable' as const })],
    ['not listed', async () => ({ ok: false as const, kind: 'unsupported' as const })],
    ['not reached', async () => ({ ok: false as const, kind: 'unreachable' as const })],
    [
      'a throw',
      async () => {
        throw new Error('down')
      },
    ],
  ])('%s is not a delete, and the record says failed', async (_, withdraw) => {
    const intents = new MemoryNoteDeleteIntents()
    expect(await withdrawNote({ withdraw, intents }, 'urn:uuid:a')).toBe(false)
    expect(intents.get('urn:uuid:a')?.state).toBe('failed')
  })

  it('CONTROL: an ok withdraw whose record cannot be completed is still a delete (the VTA answered ok)', async () => {
    const intents = {
      put: async () => undefined,
      complete: async () => {
        throw new Error('storage')
      },
      get: () => undefined,
    }
    expect(await withdrawNote({ withdraw: async () => deleted, intents }, 'urn:uuid:a')).toBe(true)
  })
})

describe('withdrawNotes', () => {
  it('one at a time, in the order given, each one answered before the next is sent', async () => {
    const log: string[] = []
    let open = 0
    const withdraw = jest.fn(async (entryId: string) => {
      open += 1
      log.push(`start ${entryId} open=${open}`)
      await new Promise((resolve) => setTimeout(resolve, 1))
      open -= 1
      if (entryId === 'b') return { ok: false as const, kind: 'unreachable' as const }
      return deleted
    })
    const outcome = await withdrawNotes({ withdraw, intents: new MemoryNoteDeleteIntents() }, ['a', 'b', 'c'])
    expect(log).toEqual(['start a open=1', 'start b open=1', 'start c open=1'])
    expect(outcome).toEqual({ deleted: ['a', 'c'], failed: ['b'] })
  })
})

describe('the "Delete all" title', () => {
  it('reads "Delete your note?" for one and "Delete all 3 notes?" for many', async () => {
    const i18n = i18next.createInstance()
    await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
    expect(i18n.t('ConnectedAgents.ProfileDeleteAllTitle', { count: 1 })).toBe('Delete your note?')
    expect(i18n.t('ConnectedAgents.ProfileDeleteAllTitle', { count: 3 })).toBe('Delete all 3 notes?')
    expect(i18n.t('ConnectedAgents.ProfileDeleteAllPartly', { done: 2, count: 3 })).toBe(
      'Deleted 2 of 3. Try again for the rest.'
    )
  })
})
