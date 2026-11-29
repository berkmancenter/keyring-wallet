/**
 * The access list pages, and listAcl reads every page (VtaClient.listAclChecked).
 *
 * At vta 0.87.2 (VTI-Fig, bf35b6787) `acl/list` 0.4 answers at most 100 entries to a request with no `limit`, sorted
 * by DID, with a `nextCursor` when more remain (vta-service operations/acl_v0_3.rs). Measured on a lab VTA at that
 * commit on 2026-11-28: of 106 entries the first page held 100 and the cursor brought the other 6. Before this,
 * listAcl kept the first page and logged a warning. Its three callers (the admin's device list, adding a backup
 * phone, hidden vetting) look for an entry in it, which past 100 could be on page 2.
 */
import { ACL_LIST_MAX_PAGES, VTA_TASK, VtaClient, aclListContinuation } from '../module/VtaClient'
import { VtiRefusal } from '../module/vtiAgent'

const VTA = 'did:webvh:agent'
const PHONE = 'did:key:z6MkPhoneManager'

/** `n` admin entries, `did:key:z…000`, `…001`, …, so a page's order is the DID order a VTA sorts by. */
const entries = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({ subject: `did:key:z${String(from + i).padStart(3, '0')}`, role: 'admin' }))

/** A VTA serving only `served`; `answer` gives the payload of a served one, from the payload it was sent. */
function agentServing(served: string[], answer: (payload: Record<string, unknown>) => unknown) {
  const warn = jest.fn()
  const vta = new VtaClient({ config: { logger: { info: jest.fn(), warn } } } as never, VTA, {} as never, {})
  jest.spyOn(vta, 'managerDid', 'get').mockReturnValue(PHONE)
  const send = jest
    .spyOn(vta as unknown as { sendTask: (...a: unknown[]) => Promise<unknown> }, 'sendTask')
    .mockImplementation(async (type: unknown, payload: unknown) => {
      const t = String(type)
      if (!served.includes(t)) {
        const family = t.replace(/\/[0-9.]+$/, '/')
        throw new VtiRefusal('unsupportedVersion', `unsupported version: ${t}`, {
          requestedType: t,
          servedVersions: served.filter((s) => s.startsWith(family)),
        })
      }
      return answer(payload as Record<string, unknown>)
    })
  return {
    vta,
    warn,
    sent: () => send.mock.calls.map((c) => ({ type: String(c[0]), payload: c[1] as Record<string, unknown> })),
  }
}

/** A Fig VTA: acl/list 0.4 only, 100 a page, `nextCursor` naming the page after. */
function figVta(total: number) {
  return agentServing([VTA_TASK.aclList04], (payload) => {
    const from = typeof payload.cursor === 'string' ? Number(payload.cursor.replace('after-', '')) : 0
    const n = Math.min(100, total - from)
    return { entries: entries(from, n), ...(from + n < total ? { nextCursor: `after-${from + n}` } : {}) }
  })
}

describe('listAcl reads every page of the access list', () => {
  it('106 entries, as measured at Fig: two pages, every entry, the second asked by its cursor in the same version', async () => {
    const { vta, sent, warn } = figVta(106)
    const listed = await vta.listAclChecked()
    expect(listed.partial).toBe(false)
    expect(listed.entries).toHaveLength(106)
    expect(listed.entries.map((e) => e.subject)).toContain('did:key:z105')
    const lists = sent().filter((s) => s.type.includes('/acl/list/'))
    expect(lists.map((s) => s.type)).toEqual([VTA_TASK.aclList04, VTA_TASK.aclList04])
    expect(lists.map((s) => s.payload)).toEqual([{}, { cursor: 'after-100' }])
    expect(warn).not.toHaveBeenCalled()
    await expect(vta.listAcl()).resolves.toHaveLength(106)
  })

  it('the control: a list that fits one page is asked once, as before', async () => {
    const { vta, sent } = figVta(3)
    await expect(vta.listAclChecked()).resolves.toMatchObject({ partial: false, entries: entries(0, 3) })
    expect(sent().filter((s) => s.type.includes('/acl/list/'))).toHaveLength(1)
  })

  it('an older VTA: acl/list 0.1 says truncated with a cursor, and is followed the same way', async () => {
    const { vta, sent } = agentServing([VTA_TASK.aclList], (payload) =>
      payload.cursor === 'c2'
        ? { entries: entries(2, 1), truncated: false }
        : { entries: entries(0, 2), truncated: true, cursor: 'c2' }
    )
    await expect(vta.listAclChecked()).resolves.toEqual({ partial: false, entries: entries(0, 3) })
    expect(
      sent()
        .filter((s) => s.type === VTA_TASK.aclList)
        .map((s) => s.payload)
    ).toEqual([{}, { cursor: 'c2' }])
  })

  it('stops and says partial: a truncated page with no cursor, a cursor sent before, and the page cap', async () => {
    const noCursor = agentServing([VTA_TASK.aclList04], () => ({ entries: entries(0, 1), truncated: true }))
    await expect(noCursor.vta.listAclChecked()).resolves.toMatchObject({ partial: true })
    expect(noCursor.sent()).toHaveLength(1)
    expect(noCursor.warn).toHaveBeenCalledWith(expect.stringContaining('partial access list'))

    const repeats = agentServing([VTA_TASK.aclList04], () => ({ entries: entries(0, 1), nextCursor: 'same' }))
    await expect(repeats.vta.listAclChecked()).resolves.toMatchObject({ partial: true })
    expect(repeats.sent()).toHaveLength(2)

    const endless = agentServing([VTA_TASK.aclList04], (payload) => ({
      entries: entries(0, 1),
      nextCursor: `${String(payload.cursor ?? '')}x`,
    }))
    await expect(endless.vta.listAclChecked()).resolves.toMatchObject({ partial: true })
    expect(endless.sent()).toHaveLength(ACL_LIST_MAX_PAGES)
  })
})

describe("an acl/list page's continuation", () => {
  it('reads nextCursor (0.3, 0.4), and cursor beside truncated (0.1, 0.2)', () => {
    expect(aclListContinuation({ nextCursor: 'n' })).toEqual({ remaining: true, cursor: 'n' })
    expect(aclListContinuation({ truncated: true, cursor: 'c' })).toEqual({ remaining: true, cursor: 'c' })
    expect(aclListContinuation({ truncated: true })).toEqual({ remaining: true })
  })

  it('the control: a last page, or a cursor beside truncated false, is not a continuation', () => {
    expect(aclListContinuation({ truncated: false, cursor: 'c' })).toEqual({ remaining: false })
    expect(aclListContinuation({})).toEqual({ remaining: false })
    expect(aclListContinuation(undefined)).toEqual({ remaining: false })
    expect(aclListContinuation({ nextCursor: '' })).toEqual({ remaining: false })
  })
})
