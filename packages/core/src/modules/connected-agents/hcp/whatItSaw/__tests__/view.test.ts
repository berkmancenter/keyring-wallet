/**
 * `hcpWhatItSawView` over answers read through the real `readHcpAudit` and `readHcpSummary` from a fake VTA: the row
 * per event type, the grant filter, newest first, the summary line, empty, the 500 cut, unreachable and refusal kept
 * apart, an unknown purpose never showing its IRI, and a revoked or an expired grant as the screen would word it.
 */
import { HCP_DISCLOSURES_SUMMARY } from '../../types'
import type { HcpCallOutcome } from '../../vtaPort'
import { HcpOffError } from '../../vtaPort'
import { HCP_AUDIT_READ, readHcpAudit, type HcpAuditRead } from '../audit'
import { readHcpSummary, type HcpClientSummary } from '../summary'
import { hcpWhatItSawText, hcpWhatItSawView, type HcpWhatItSawView } from '../view'
import {
  auditEvent,
  CLIENT,
  fakeVta,
  GRANT,
  OTHER_GRANT,
  PERSONALISATION,
  readEvent,
  refusal,
  summaryAnswer,
  TASK_EXECUTION,
} from './fixtures/fakeVta'
import { expectValid, whatItSawSchemas } from './fixtures/whatItSawSchemas'

const SCHEMAS = whatItSawSchemas()
const S = SCHEMAS[HCP_AUDIT_READ]
const NOW = new Date('2026-11-27T10:25:00.000Z')
const AGENT = { name: 'My notes agent', grantIds: [GRANT] }

async function auditOf(events: unknown[], extra: Record<string, unknown> = {}): Promise<HcpAuditRead> {
  const answer = { events, ...extra }
  expectValid(S.response, answer)
  return readHcpAudit(fakeVta(() => answer).port, { client: CLIENT })
}

async function summaryOf(change: Record<string, unknown> = {}): Promise<HcpCallOutcome<HcpClientSummary | undefined>> {
  return readHcpSummary(fakeVta(() => summaryAnswer(change)).port, CLIENT)
}

const asView = (result: ReturnType<typeof hcpWhatItSawView>): HcpWhatItSawView => {
  if ('off' in result) throw new Error('off')
  return result
}

const FAILS = {
  refused: () => Promise.reject(refusal()),
  unreachable: () => Promise.reject(new Error('timeout')),
  off: () => Promise.reject(new HcpOffError()),
}
const failingAudit = (how: keyof typeof FAILS) => readHcpAudit(fakeVta(FAILS[how]).port, { client: CLIENT })
const failingSummary = (how: keyof typeof FAILS) => readHcpSummary(fakeVta(FAILS[how]).port, CLIENT)

/** A `revocation.notified` with HCP 8.2's `data` for `outcome` (delivered or abandoned). */
const notified = (timestamp: string, outcome: string) =>
  auditEvent('revocation.notified', timestamp, {
    data: { outcome, attempts: outcome === 'delivered' ? 1 : 5, lastUseUntil: '2026-11-27T12:05:00.000Z' },
  })

const NOTE_A = 'urn:uuid:6a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const NOTE_B = 'urn:uuid:7b2e3d4c-5f6a-4b7c-9d8e-0f1a2b3c4d5e'
/** As `auditOf`, unchecked: an item with an invalid version is one the schema refuses, and the reader must drop. */
const auditUnchecked = (events: unknown[]) => readHcpAudit(fakeVta(() => ({ events })).port, { client: CLIENT })

describe('hcpWhatItSawView: the notes a read names', () => {
  it("gives each of a read's rows its notes, each once, only those naming an entry and a version", async () => {
    const read = auditEvent('context.read', '2026-11-27T10:05:00.000Z', {
      categories: ['general_preferences', 'work_context'],
      purpose: PERSONALISATION,
      disclosed: [
        { entryId: NOTE_A, version: 2, useUntil: '2026-11-27T11:05:00.000Z' },
        { entryId: NOTE_B, version: 1, useUntil: '2026-11-27T11:05:00.000Z' },
        { entryId: NOTE_A, version: 2, useUntil: '2026-11-27T11:05:00.000Z' },
        { entryId: NOTE_B, version: 0, useUntil: '2026-11-27T11:05:00.000Z' },
      ],
    })
    const view = asView(hcpWhatItSawView(AGENT, await auditUnchecked([read]), await summaryOf(), NOW))
    const notes = [
      { entryId: NOTE_A, version: 2 },
      { entryId: NOTE_B, version: 1 },
    ]
    expect(view.rows).toEqual([
      { key: 'WhatItSawRead', params: expect.objectContaining({ category: 'general_preferences' }), notes },
      { key: 'WhatItSawRead', params: expect.objectContaining({ category: 'work_context' }), notes },
    ])
  })

  // control: a read naming no note by both entry and version has no `notes`, so its row does not open.
  it('control: a read with no usable note references carries no notes', async () => {
    const read = auditEvent('context.read', '2026-11-27T10:05:00.000Z', {
      categories: ['general_preferences'],
      purpose: PERSONALISATION,
      disclosed: [{ entryId: NOTE_A, version: 0, useUntil: '2026-11-27T11:05:00.000Z' }],
    })
    const audit = await auditUnchecked([readEvent('2026-11-27T10:04:00.000Z', []), read])
    const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
    expect(view.rows).toHaveLength(2)
    for (const row of view.rows) expect('notes' in row).toBe(false)
  })
})

describe('hcpWhatItSawView', () => {
  it('maps each event type to its row, newest first, and leaves other event types out', async () => {
    const audit = await auditOf([
      auditEvent('grant.issued', '2026-11-27T10:00:00.000Z'),
      readEvent('2026-11-27T10:05:00.000Z', ['general_preferences', 'work_context']),
      auditEvent('rule.set', '2026-11-27T10:06:00.000Z'),
      readEvent('2026-11-27T10:10:00.000Z', ['health_context'], TASK_EXECUTION),
      auditEvent('grant.revoked', '2026-11-27T10:20:00.000Z'),
      notified('2026-11-27T10:21:00.000Z', 'delivered'),
    ])
    const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
    expect(view.title).toEqual({ key: 'WhatItSawTitle', params: { name: 'My notes agent' } })
    expect(view.rows).toEqual([
      { key: 'WhatItSawTold', params: { time: '2026-11-27T10:21:00.000Z' } },
      { key: 'WhatItSawRevoked', params: { time: '2026-11-27T10:20:00.000Z' } },
      {
        key: 'WhatItSawRead',
        params: { category: 'health_context', purpose: 'taskExecution', time: '2026-11-27T10:10:00.000Z' },
      },
      {
        key: 'WhatItSawRead',
        params: { category: 'general_preferences', purpose: 'personalisation', time: '2026-11-27T10:05:00.000Z' },
      },
      {
        key: 'WhatItSawRead',
        params: { category: 'work_context', purpose: 'personalisation', time: '2026-11-27T10:05:00.000Z' },
      },
      { key: 'WhatItSawConnected', params: { time: '2026-11-27T10:00:00.000Z' } },
    ])
    expect(view.empty).toBeUndefined()
    expect(view.error).toBeUndefined()
    expect(view.more).toBeUndefined()
  })

  // VTI #3012: a redaction erases who acted, not what happened. The row is matched by grantId, never by initiator id.
  describe('a redacted context-client row', () => {
    const redact = (e: ReturnType<typeof auditEvent>) =>
      Object.assign(e, {
        participants: {
          initiator: { role: 'context-client', id: 'redacted' },
          provider: { id: 'did:web:vta.example' },
        },
      })

    it("is kept for the client whose grant it names, and not shown for another client's grant", async () => {
      const audit = await auditOf([
        redact(readEvent('2026-11-27T10:05:00.000Z', ['work_context'])),
        redact(auditEvent('grant.revoked', '2026-11-27T10:20:00.000Z')),
        { ...redact(readEvent('2026-11-27T10:06:00.000Z', ['health_context'])), grantId: OTHER_GRANT },
      ])
      const own = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
      expect(own.rows).toEqual([
        { key: 'WhatItSawRevoked', params: { time: '2026-11-27T10:20:00.000Z' } },
        {
          key: 'WhatItSawRead',
          params: { category: 'work_context', purpose: 'personalisation', time: '2026-11-27T10:05:00.000Z' },
        },
      ])
      const other = asView(hcpWhatItSawView({ name: 'Other', grantIds: [OTHER_GRANT] }, audit, await summaryOf(), NOW))
      expect(other.rows).toEqual([
        {
          key: 'WhatItSawRead',
          params: { category: 'health_context', purpose: 'personalisation', time: '2026-11-27T10:06:00.000Z' },
        },
      ])
    })
  })

  it('sorts by time, not by the order the log gave', async () => {
    const audit = await auditOf([
      readEvent('2026-11-27T10:10:00.000Z', ['work_context']),
      readEvent('2026-11-27T10:00:00.000Z', ['values_and_ethics']),
      readEvent('2026-11-27T10:20:00.000Z', ['location_context']),
    ])
    const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
    expect(view.rows.map((r) => r.params.time)).toEqual([
      '2026-11-27T10:20:00.000Z',
      '2026-11-27T10:10:00.000Z',
      '2026-11-27T10:00:00.000Z',
    ])
  })

  it('shows only this agent’s grants: an event of another grant, or of none, is left out', async () => {
    const audit = await auditOf([
      readEvent('2026-11-27T10:05:00.000Z', ['work_context']),
      { ...readEvent('2026-11-27T10:06:00.000Z', ['health_context']), grantId: OTHER_GRANT },
      { ...auditEvent('grant.issued', '2026-11-27T10:07:00.000Z'), grantId: null },
    ])
    const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0].params).toMatchObject({ category: 'work_context' })
  })

  it('control: the other grant’s event appears when it is one of the agent’s grants', async () => {
    const audit = await auditOf([
      { ...readEvent('2026-11-27T10:06:00.000Z', ['health_context']), grantId: OTHER_GRANT },
    ])
    const filtered = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
    const both = asView(hcpWhatItSawView({ ...AGENT, grantIds: [GRANT, OTHER_GRANT] }, audit, await summaryOf(), NOW))
    expect(filtered.rows).toHaveLength(0)
    expect(both.rows).toHaveLength(1)
  })

  it('reads an unknown category as other, and a read with none as one other row', async () => {
    const audit = await auditOf([
      readEvent('2026-11-27T10:05:00.000Z', ['hobbies']),
      readEvent('2026-11-27T10:06:00.000Z', []),
    ])
    const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
    expect(view.rows.map((r) => r.params)).toEqual([
      expect.objectContaining({ category: 'other' }),
      expect.objectContaining({ category: 'other' }),
    ])
  })

  it('an unknown purpose, or none, reads "for another purpose" and never shows its IRI', async () => {
    const iri = 'https://hcp.example/purposes/personalization'
    const audit = await auditOf([
      readEvent('2026-11-27T10:05:00.000Z', ['work_context'], iri),
      readEvent('2026-11-27T10:06:00.000Z', ['work_context'], null),
    ])
    const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
    expect(view.rows.map((r) => r.key)).toEqual(['WhatItSawReadOther', 'WhatItSawReadOther'])
    for (const lang of ['en', 'fr', 'ptBr'] as const)
      for (const row of view.rows) {
        const text = hcpWhatItSawText(row, lang)
        expect(text).not.toContain('http')
        expect(text).not.toContain('{{')
      }
    expect(hcpWhatItSawText(view.rows[1], 'en')).toBe('Read your work for another purpose, 2026-11-27T10:05:00.000Z')
  })

  it('renders a read row in the plan §6 placement, in each language', async () => {
    const audit = await auditOf([readEvent('2026-11-27T10:05:00.000Z', ['general_preferences'])])
    const row = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW)).rows[0]
    expect(hcpWhatItSawText(row, 'en')).toBe(
      'Read your general preferences to personalize its answers for you, 2026-11-27T10:05:00.000Z'
    )
    expect(hcpWhatItSawText(row, 'fr')).toBe(
      'A lu « préférences générales » pour personnaliser ses réponses pour vous, 2026-11-27T10:05:00.000Z'
    )
    expect(hcpWhatItSawText(row, 'ptBr')).toBe(
      'Leu "preferências gerais" para personalizar as respostas para você, 2026-11-27T10:05:00.000Z'
    )
  })

  describe('the summary line', () => {
    it('counts the reads, lists the categories’ labels and says until when', async () => {
      const view = asView(hcpWhatItSawView(AGENT, await auditOf([]), await summaryOf(), NOW))
      expect(view.summaryLine).toEqual({
        key: 'WhatItSawSummary',
        params: {
          n: 3,
          categories: ['general_preferences', 'work_context'],
          last: '2026-11-27T10:20:00.000Z',
          until: '2026-11-27T10:30:00.000Z',
        },
      })
      expect(hcpWhatItSawText(view.summaryLine!, 'en')).toBe(
        '3 reads of general preferences and work, last at 2026-11-27T10:20:00.000Z. It can use what it read until 2026-11-27T10:30:00.000Z.'
      )
    })

    it('is singular for one read, and drops "until" when it is null or already past', async () => {
      const one = asView(hcpWhatItSawView(AGENT, await auditOf([]), await summaryOf({ retrievals: 1 }), NOW))
      expect(one.summaryLine?.key).toBe('WhatItSawSummaryOne')
      const none = asView(hcpWhatItSawView(AGENT, await auditOf([]), await summaryOf({ usableUntil: null }), NOW))
      expect(none.summaryLine?.key).toBe('WhatItSawSummaryNoUntil')
      const later = new Date('2026-11-27T10:30:00.000Z')
      const past = asView(hcpWhatItSawView(AGENT, await auditOf([]), await summaryOf({ retrievals: 1 }), later))
      expect(past.summaryLine?.key).toBe('WhatItSawSummaryOneNoUntil')
    })

    it('merges categories that share a label', async () => {
      const summary = await summaryOf({ categories: ['hobbies', 'https://example.org/c/x', 'work_context'] })
      const view = asView(hcpWhatItSawView(AGENT, await auditOf([]), summary, NOW))
      expect(view.summaryLine?.params.categories).toEqual(['other', 'work_context'])
    })

    it('is absent with no summary entry, or with no retrievals', async () => {
      const zero = asView(hcpWhatItSawView(AGENT, await auditOf([]), await summaryOf({ retrievals: 0 }), NOW))
      expect(zero.summaryLine).toBeUndefined()
      const none = asView(hcpWhatItSawView(AGENT, await auditOf([]), { ok: true, value: undefined }, NOW))
      expect(none.summaryLine).toBeUndefined()
    })
  })

  it('is empty when the audit read answered and holds no read, even with grant events', async () => {
    const audit = await auditOf([auditEvent('grant.issued', '2026-11-27T10:00:00.000Z')])
    const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf({ retrievals: 0 }), NOW))
    expect(view.empty).toEqual({ key: 'WhatItSawEmpty' })
    expect(view.rows).toHaveLength(1)
  })

  it('says the list is cut at 500', async () => {
    const audit: HcpAuditRead = { events: [], cut: true }
    expect(asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW)).more).toEqual({ key: 'WhatItSawMore' })
  })

  it('on an unreachable read says so, keeps what the other read returned, and is not empty', async () => {
    const view = asView(hcpWhatItSawView(AGENT, await failingAudit('unreachable'), await summaryOf(), NOW))
    expect(view.error).toEqual({ key: 'WhatItSawUnreachable' })
    expect(view.summaryLine?.key).toBe('WhatItSawSummary')
    expect(view.empty).toBeUndefined()
    const audit = await auditOf([readEvent('2026-11-27T10:05:00.000Z', ['work_context'])])
    const other = asView(hcpWhatItSawView(AGENT, audit, await failingSummary('unreachable'), NOW))
    expect(other.error).toEqual({ key: 'WhatItSawUnreachable' })
    expect(other.rows).toHaveLength(1)
    expect(other.summaryLine).toBeUndefined()
  })

  it('a refusal has its own key, distinct from unreachable, and wins over it', async () => {
    const refused = asView(hcpWhatItSawView(AGENT, await failingAudit('refused'), await summaryOf(), NOW))
    expect(refused.error).toEqual({ key: 'WhatItSawRefused' })
    const both = asView(
      hcpWhatItSawView(AGENT, await failingAudit('unreachable'), await failingSummary('refused'), NOW)
    )
    expect(both.error).toEqual({ key: 'WhatItSawRefused' })
  })

  it('with the flags off gives off, and no copy', async () => {
    expect(hcpWhatItSawView(AGENT, await failingAudit('off'), await summaryOf(), NOW)).toEqual({ off: true })
    expect(hcpWhatItSawView(AGENT, await auditOf([]), await failingSummary('off'), NOW)).toEqual({ off: true })
  })

  // HCP 6.2.3 appends revocation.notified "on first successful delivery, and on abandonment after retries are
  // exhausted, with the outcome recorded in detail"; HCP 8.2 records it as `data.outcome`, `delivered` or `abandoned`.
  describe('the revoke notice', () => {
    const ISSUED = auditEvent('grant.issued', '2026-11-27T10:00:00.000Z')
    const READ = readEvent('2026-11-27T10:05:00.000Z', ['work_context'])
    const REVOKED = auditEvent('grant.revoked', '2026-11-27T10:20:00.000Z')
    const AT = '2026-11-27T11:25:00.000Z'
    const LATER = new Date('2026-11-27T11:30:00.000Z')

    const rowsOf = async (event: unknown) => {
      const audit = await auditOf([ISSUED, READ, REVOKED, event])
      return asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), LATER)).rows.map((row) =>
        hcpWhatItSawText(row, 'en')
      )
    }

    it('revoked and the notice abandoned: the abandonment event is not "Told it was revoked"', async () => {
      expect(await rowsOf(notified(AT, 'abandoned'))).toEqual([
        'Stopped trying to tell it it was revoked, 2026-11-27T11:25:00.000Z',
        'Revoked, 2026-11-27T10:20:00.000Z',
        'Read your work to personalize its answers for you, 2026-11-27T10:05:00.000Z',
        'Connected, 2026-11-27T10:00:00.000Z',
      ])
    })

    it('control: revoked and the notice delivered is "Told it was revoked"', async () => {
      expect((await rowsOf(notified(AT, 'delivered')))[0]).toBe('Told it was revoked, 2026-11-27T11:25:00.000Z')
    })

    it.each([
      ['no data', {}],
      ['data with no outcome', { data: { attempts: 5 } }],
      ['an outcome it does not know', { data: { outcome: 'pending' } }],
      ['an outcome that is not a string', { data: { outcome: true } }],
      ['the outcome under v1’s `detail`, not `data`', { detail: { outcome: 'delivered' } }],
    ])('%s: not told, never a delivery it cannot see', async (_, change) => {
      const rows = await rowsOf(auditEvent('revocation.notified', AT, change))
      expect(rows[0]).toBe('Stopped trying to tell it it was revoked, 2026-11-27T11:25:00.000Z')
    })

    it('the abandoned row in each language, every placeholder filled', async () => {
      const audit = await auditOf([notified(AT, 'abandoned')])
      const [row] = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), LATER)).rows
      expect(row).toEqual({ key: 'WhatItSawNotTold', params: { time: AT } })
      expect(hcpWhatItSawText(row, 'fr')).toBe(`Nous avons cessé d'essayer de l'informer de la révocation, ${AT}`)
      expect(hcpWhatItSawText(row, 'ptBr')).toBe(`Paramos de tentar avisá-lo da revogação, ${AT}`)
    })
  })

  describe('a revoked or expired grant', () => {
    const SUMMARY = SCHEMAS[HCP_DISCLOSURES_SUMMARY]

    /**
     * The summary read with `change` applied to its entry, the answer checked against the response schema. The view
     * does not read `grants[].status`; it is set so that the answer is the one a VTA would give for that grant.
     */
    async function endedSummary(
      change: Record<string, unknown>
    ): Promise<HcpCallOutcome<HcpClientSummary | undefined>> {
      const answer = summaryAnswer(change)
      expectValid(SUMMARY.response, answer)
      return readHcpSummary(fakeVta(() => answer).port, CLIENT)
    }

    const textOf = (view: HcpWhatItSawView) => ({
      title: hcpWhatItSawText(view.title, 'en'),
      summary: view.summaryLine && hcpWhatItSawText(view.summaryLine, 'en'),
      rows: view.rows.map((row) => hcpWhatItSawText(row, 'en')),
    })

    const ISSUED = auditEvent('grant.issued', '2026-11-27T10:00:00.000Z')
    const READ = readEvent('2026-11-27T10:05:00.000Z', ['work_context'])
    const REVOKED = auditEvent('grant.revoked', '2026-11-27T10:20:00.000Z')
    const ONE_READ = {
      categories: ['work_context'],
      retrievals: 1,
      firstAt: '2026-11-27T10:05:00.000Z',
      lastAt: '2026-11-27T10:05:00.000Z',
    }

    it('revoked and told: finding 6’s rows, the read before the revoke kept, and no "until" past the delivery', async () => {
      const audit = await auditOf([
        ISSUED,
        READ,
        REVOKED,
        auditEvent('revocation.notified', '2026-11-27T10:21:00.000Z', { data: { outcome: 'delivered' } }),
      ])
      // HCP 8.6: with the notice delivered, usableUntil is the time of delivery.
      const summary = await endedSummary({
        ...ONE_READ,
        grants: [{ grantId: GRANT, status: 'revoked' }],
        usableUntil: '2026-11-27T10:21:00.000Z',
        notification: 'delivered',
      })
      const view = asView(hcpWhatItSawView(AGENT, audit, summary, NOW))
      expect(textOf(view)).toEqual({
        title: 'What "My notes agent" read',
        summary: '1 read of work, at 2026-11-27T10:05:00.000Z.',
        rows: [
          'Told it was revoked, 2026-11-27T10:21:00.000Z',
          'Revoked, 2026-11-27T10:20:00.000Z',
          'Read your work to personalize its answers for you, 2026-11-27T10:05:00.000Z',
          'Connected, 2026-11-27T10:00:00.000Z',
        ],
      })
      expect(view.empty).toBeUndefined()
      expect(view.error).toBeUndefined()
    })

    it('revoked, the notice not yet delivered: no "Told" row, and "until" while the read is usable, then dropped', async () => {
      // Within HCP 9.9's retries (at least 5 attempts over at least 1 hour): no revocation.notified yet.
      const audit = await auditOf([ISSUED, READ, REVOKED])
      const summary = await endedSummary({
        ...ONE_READ,
        grants: [{ grantId: GRANT, status: 'revoked' }],
        usableUntil: '2026-11-27T10:35:00.000Z',
        notification: 'none',
      })
      expect(textOf(asView(hcpWhatItSawView(AGENT, audit, summary, NOW)))).toEqual({
        title: 'What "My notes agent" read',
        summary: '1 read of work, at 2026-11-27T10:05:00.000Z. It can use what it read until 2026-11-27T10:35:00.000Z.',
        rows: [
          'Revoked, 2026-11-27T10:20:00.000Z',
          'Read your work to personalize its answers for you, 2026-11-27T10:05:00.000Z',
          'Connected, 2026-11-27T10:00:00.000Z',
        ],
      })
      // Once the read's use-until has passed, the summary no longer says it can use it.
      const after = asView(hcpWhatItSawView(AGENT, audit, summary, new Date('2026-11-27T10:40:00.000Z')))
      expect(textOf(after).summary).toBe('1 read of work, at 2026-11-27T10:05:00.000Z.')
    })

    it('expired: the reads kept, and "until" kept past the expiry while they are usable, then dropped', async () => {
      const audit = await auditOf([
        auditEvent('grant.issued', '2026-11-27T10:00:00.000Z'),
        readEvent('2026-11-27T10:05:00.000Z', ['work_context']),
        readEvent('2026-11-27T13:50:00.000Z', ['health_context'], TASK_EXECUTION),
      ])
      // A 4-hour grant issued at 10:00 expired at 14:00; what it read at 13:50 stays usable until 14:10.
      const summary = await endedSummary({
        grants: [{ grantId: GRANT, status: 'expired' }],
        categories: ['work_context', 'health_context'],
        purposes: [PERSONALISATION, TASK_EXECUTION],
        retrievals: 2,
        lastAt: '2026-11-27T13:50:00.000Z',
        usableUntil: '2026-11-27T14:10:00.000Z',
      })
      const rows = [
        'Read your health information to do the tasks you ask of it, 2026-11-27T13:50:00.000Z',
        'Read your work to personalize its answers for you, 2026-11-27T10:05:00.000Z',
        'Connected, 2026-11-27T10:00:00.000Z',
      ]
      const expired = asView(hcpWhatItSawView(AGENT, audit, summary, new Date('2026-11-27T14:05:00.000Z')))
      expect(textOf(expired)).toEqual({
        title: 'What "My notes agent" read',
        summary:
          '2 reads of work and health information, last at 2026-11-27T13:50:00.000Z. It can use what it read until 2026-11-27T14:10:00.000Z.',
        rows,
      })
      expect(expired.empty).toBeUndefined()
      const later = asView(hcpWhatItSawView(AGENT, audit, summary, new Date('2026-11-27T15:00:00.000Z')))
      expect(textOf(later)).toEqual({
        title: 'What "My notes agent" read',
        summary: '2 reads of work and health information, last at 2026-11-27T13:50:00.000Z.',
        rows,
      })
    })
  })

  describe('an agent whose grant is not known (no grant id on the record)', () => {
    const UNKNOWN = { name: 'My notes agent', grantIds: [] as string[] }

    it('shows neither rows, the summary line nor "hasn\'t read anything": the summary read does not contradict the list', async () => {
      // The summary (not by grant) counts 3 reads; the audit log holds a read too. With no grant id, say nothing of either.
      const audit = await auditOf([readEvent('2026-11-27T10:05:00.000Z', ['general_preferences'])])
      const view = asView(hcpWhatItSawView(UNKNOWN, audit, await summaryOf(), NOW))
      expect(view.unknown).toEqual({ key: 'WhatItSawUnknown' })
      expect(view.rows).toEqual([])
      expect(view.summaryLine).toBeUndefined()
      expect(view.empty).toBeUndefined()
      expect(view.error).toBeUndefined()
      expect(hcpWhatItSawText(view.unknown as { key: 'WhatItSawUnknown' }, 'en')).toBe(
        "We can't tell yet what it has read."
      )
    })

    it('control: the same reads under a known grant show the rows and the summary line, and no unknown line', async () => {
      const audit = await auditOf([readEvent('2026-11-27T10:05:00.000Z', ['general_preferences'])])
      const view = asView(hcpWhatItSawView(AGENT, audit, await summaryOf(), NOW))
      expect(view.unknown).toBeUndefined()
      expect(view.rows).toHaveLength(1)
      expect(view.summaryLine).toBeDefined()
    })

    it('still reports a failed read, beside the unknown line', async () => {
      const view = asView(hcpWhatItSawView(UNKNOWN, await failingAudit('unreachable'), await summaryOf(), NOW))
      expect(view.unknown).toBeDefined()
      expect(view.error).toEqual({ key: 'WhatItSawUnreachable' })
      expect(view.empty).toBeUndefined()
      expect(asView(hcpWhatItSawView(UNKNOWN, await auditOf([]), await failingSummary('refused'), NOW)).error).toEqual({
        key: 'WhatItSawRefused',
      })
    })

    it('flags off still win', async () => {
      expect(hcpWhatItSawView(UNKNOWN, await failingAudit('off'), await summaryOf(), NOW)).toEqual({ off: true })
    })
  })
})

describe('hcpWhatItSawView: reads that look the same', () => {
  const NOTE = (n: number) => `urn:uuid:6a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c${String(n).padStart(2, '0')}`
  const read = (timestamp: string, entries: number[] = [], category = 'general_preferences') =>
    auditEvent('context.read', timestamp, {
      categories: [category],
      purpose: PERSONALISATION,
      disclosed: entries.map((n) => ({ entryId: NOTE(n), version: 1, useUntil: '2026-11-27T11:05:00.000Z' })),
    })
  const rowsOf = async (events: unknown[]) =>
    asView(hcpWhatItSawView(AGENT, await auditUnchecked(events), await summaryOf(), NOW)).rows

  it('two reads of one title in one minute are read 1 of 2 (the older) and read 2 of 2, with their note counts', async () => {
    const rows = await rowsOf([read('2026-11-27T07:52:10.000Z', [1, 2]), read('2026-11-27T07:52:40.000Z', [3])])
    // Newest first, as always.
    expect(rows.map((r) => ('clash' in r ? r.clash : undefined))).toEqual([
      { n: 2, of: 2, noteCount: 1 },
      { n: 1, of: 2, noteCount: 2 },
    ])
  })

  it('no note count when a clashing read named no note', async () => {
    const rows = await rowsOf([read('2026-11-27T07:52:10.000Z'), read('2026-11-27T07:52:40.000Z')])
    expect(rows.map((r) => ('clash' in r ? r.clash : undefined))).toEqual([
      { n: 2, of: 2 },
      { n: 1, of: 2 },
    ])
  })

  it('three in a minute are 1 of 3 to 3 of 3', async () => {
    const rows = await rowsOf([
      read('2026-11-27T07:52:01.000Z'),
      read('2026-11-27T07:52:02.000Z'),
      read('2026-11-27T07:52:03.000Z'),
    ])
    expect(rows.map((r) => ('clash' in r ? r.clash?.n : undefined))).toEqual([3, 2, 1])
  })

  // controls: nothing is marked when the rows can already be told apart.
  it('control: another minute, another category, or a lone read is not marked', async () => {
    const rows = await rowsOf([
      read('2026-11-27T07:52:10.000Z'),
      read('2026-11-27T07:53:10.000Z'),
      read('2026-11-27T07:53:20.000Z', [], 'work_context'),
    ])
    for (const r of rows) expect('clash' in r).toBe(false)
  })

  it('control: Connected and Revoked rows at one minute are never marked', async () => {
    const rows = await rowsOf([
      auditEvent('grant.issued', '2026-11-27T07:52:10.000Z'),
      auditEvent('grant.issued', '2026-11-27T07:52:20.000Z'),
    ])
    for (const r of rows) expect('clash' in r).toBe(false)
  })

  it('says the hint in each language', () => {
    const line = { key: 'WhatItSawReadNth' as const, params: { n: 1, of: 2 } }
    expect(hcpWhatItSawText(line, 'en')).toBe('Same minute: read 1 of 2')
    expect(hcpWhatItSawText(line, 'fr')).toBe('Même minute : lecture 1 sur 2')
    expect(hcpWhatItSawText(line, 'ptBr')).toBe('Mesmo minuto: leitura 1 de 2')
  })
})
