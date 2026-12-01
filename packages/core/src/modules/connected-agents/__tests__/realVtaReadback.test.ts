/**
 * The entry Keyring grants an agent, as a real VTA lists it back, held to the check the pairing waits on.
 *
 * `fixtures/vta-0.87.2-agent-readback.json` is a recording, not a fake: the grant was sent to a VTA 0.87.2 exactly as
 * `agentGrantPayload` builds it, the agent signed in, registered as an AI agent and swapped its key, and the VTA's own
 * `acl/list` 0.4, `acl/show` 0.3 and `device/list` 0.3 answers were kept. Here they go through the app's own reading
 * of a listing (`VtaClient.findAgentEntries`, `listedEntryFrom`) into `entryLimitLost`, so a member a VTA truncates,
 * reorders, renames or drops fails here, with its name, and not on a phone in the lab.
 *
 * What a VTA does to each member Keyring sends (measured, 2026-11-30):
 * - `subject`: kept until `acl/swap-key`, then the new key;
 * - `role`, `label`, `keys: { scope: 'none' }`: kept as sent;
 * - `act`, `capabilities`, `purposes`: kept, with their members in the VTA's own order (`contexts` before `scope`);
 * - `expiresAt`: held in whole seconds, the milliseconds dropped (`…:44.537Z` sent, `…:44Z` listed);
 * - added by the VTA: `approve: { scope: 'none' }`, `createdAt` (whole seconds), `createdBy`, `delegatedBy`;
 * - the kind and the `deviceId` are not on the entry: they are the device's (`consumerKind: { kind: 'service',
 *   serviceKind: 'aiAgent' }`), whose capabilities are spelled `memoryRead` where the entry says `memory-read`;
 * - `capabilities: { scope: 'none' }` and `act.contexts: []` are refused outright (`vtaGrantRefusal`).
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { VtaClient, agentGrantPayload } from '../../trust-tasks/module/VtaClient'
import { type AgentAccessPort, accessEntryReader } from '../carriage'
import {
  type AgentConnectChoice,
  type EntryLimit,
  TEMPORARY_GRANT_MS,
  aclScopeFor,
  entryKeptLimits,
  entryLimitLost,
  expiryIso,
} from '../pairing'
import { vtaListedExpiry } from '../testing/fixtures'

type Wire = Record<string, unknown>
type Recorded = {
  sent: { entry: Wire }
  grantAnswer: { entry: Wire }
  listed: Wire
  shown: { entry: Wire }
  device: Wire
}
const recording = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'vta-0.87.2-agent-readback.json'), 'utf8')) as {
  withMemory: Recorded
  noMemory: Recorded
  phoneWire: { listed: Wire }
}

const logger = { info: jest.fn(), warn: jest.fn() }

/** The app's own client, answering the two listings from what the VTA recorded. */
function vtaListing(listed: Wire, device?: Wire) {
  const vta = new VtaClient({ config: { logger } } as never, 'did:webvh:agent', {} as never, {})
  jest.spyOn(vta, 'task').mockImplementation(async (type: string) => {
    if (type.includes('/device/list/')) return { devices: device ? [device] : [] } as never
    if (type.includes('/acl/list/')) return { entries: [listed] } as never
    throw new Error(`not asked for in this test: ${type}`)
  })
  return vta as unknown as AgentAccessPort
}

const PERSONA = 'did:webvh:persona.example:ada'

/** The choice that makes the recorded grant, approved at the instant whose 4 hours end at the expiry that was sent. */
function grantOf(recorded: Recorded) {
  const sent = recorded.sent.entry as { act: { contexts: string[] }; expiresAt: string; subject: string; label: string }
  const memory = recorded === recording.withMemory
  const choice: AgentConnectChoice = {
    name: sent.label,
    memoryContexts: memory ? [...sent.act.contexts] : [],
    ...(memory ? {} : { agentContext: sent.act.contexts[0] }),
    purposes: ['personalisation', 'taskExecution'],
    ownerPersonaDid: PERSONA,
  } as AgentConnectChoice
  const approvedAt = Date.parse(sent.expiresAt) - TEMPORARY_GRANT_MS
  return { sent, choice, approvedAt, scope: aclScopeFor(choice, approvedAt) }
}

describe.each([
  ['an agent with one memory', recording.withMemory],
  ['an agent with no memory', recording.noMemory],
])('%s: what a real VTA lists is the entry the pairing asks for', (_what, recorded) => {
  const { sent, approvedAt, scope } = grantOf(recorded)
  const deviceId = (recorded.device as { deviceId: string }).deviceId

  it('the recording was made with the grant Keyring sends, but for the expiry now sent on a whole second', () => {
    // The approval did not land on a whole second, which is the case a phone is in almost every time.
    expect(approvedAt % 1000).not.toBe(0)
    expect(scope.expiresAt).toBe(expiryIso(Date.parse(sent.expiresAt)))
    expect(Date.parse(scope.expiresAt) % 1000).toBe(0)
    expect(Date.parse(scope.expiresAt)).toBeLessThanOrEqual(Date.parse(sent.expiresAt))
    const payload = agentGrantPayload({
      subject: sent.subject,
      contexts: [...scope.contexts],
      capabilities: scope.capabilities.scope === 'listed' ? [...scope.capabilities.listed] : [],
      purposes: [...scope.purposes],
      label: scope.label,
      expiresAt: sent.expiresAt,
    })
    expect(payload).toEqual(recorded.sent)
  })

  it('read through the app, the listed entry kept every limit, found by its deviceId under the new key', async () => {
    const found = await accessEntryReader(vtaListing(recorded.listed, recorded.device)).find({
      subject: sent.subject,
      deviceId,
    })
    expect(found).toMatchObject({ reachable: true, entry: { deviceId, consumerKind: 'ai-agent', role: 'application' } })
    const entry = (found as { entry: Parameters<typeof entryLimitLost>[0] }).entry
    // The key moved: the entry is no longer under the key the grant named.
    expect(entry.subject).not.toBe(sent.subject)
    expect(entryLimitLost(entry, scope)).toBeUndefined()
    expect(entryKeptLimits(entry, scope)).toBe(true)
    // `acl/show` gives the same entry.
    const shown = await accessEntryReader(vtaListing(recorded.shown.entry, recorded.device)).find({
      subject: sent.subject,
      deviceId,
    })
    expect(entryLimitLost((shown as { entry: typeof entry }).entry, scope)).toBeUndefined()
  })

  it("the VTA's stamp on the grant's own answer is the one the entry carries under its new key, read from the whole list", async () => {
    // What the fallback grant returns for the re-list: who granted the entry and when, as the VTA answered the grant.
    const answered = recorded.grantAnswer.entry as { subject: string; createdBy: string; createdAt: string }
    expect(answered.subject).toBe(sent.subject)
    const listing = await accessEntryReader(vtaListing(recorded.listed, recorded.device)).all?.()
    expect(listing).toMatchObject({ reachable: true, complete: true })
    const [entry] = (listing as { entries: Parameters<typeof entryLimitLost>[0][] }).entries
    // Moved to another key, with the same stamp and label, and every limit as granted: the entry the re-list takes.
    expect(entry.subject).not.toBe(sent.subject)
    expect({ createdBy: entry.createdBy, createdAt: entry.createdAt }).toEqual({
      createdBy: answered.createdBy,
      createdAt: answered.createdAt,
    })
    expect(entry.label).toBe(scope.label)
    expect(entryLimitLost(entry, scope)).toBeUndefined()
  })

  it('CONTROL: held to an expiry with milliseconds, as it was sent before, the same entry lost its expiry', async () => {
    const found = await accessEntryReader(vtaListing(recorded.listed, recorded.device)).find({
      subject: sent.subject,
      deviceId,
    })
    const entry = (found as { entry: Parameters<typeof entryLimitLost>[0] }).entry
    // What the VTA lists is the time sent, cut to the second, and never that time itself.
    expect(recorded.listed.expiresAt).toBe(vtaListedExpiry(sent.expiresAt))
    expect(recorded.listed.expiresAt).not.toBe(sent.expiresAt)
    expect(entryLimitLost(entry, { ...scope, expiresAt: sent.expiresAt })).toBe('expiry')
  })

  it.each<[EntryLimit, (listed: Wire, device: Wire) => [Wire, Wire | undefined]]>([
    ['kind', (l, d) => [l, { ...d, consumerKind: { kind: 'browser' } }]],
    // With no device there is neither a kind nor a deviceId: the kind is the first of the two to be named.
    ['kind', (l) => [l, undefined]],
    ['role', (l, d) => [{ ...l, role: 'reader' }, d]],
    ['keys', (l, d) => [{ ...l, keys: { scope: 'all' } }, d]],
    ['contexts', (l, d) => [{ ...l, act: { scope: 'contexts', contexts: ['keyring-memory-0therpers'] } }, d]],
    ['purposes', (l, d) => [{ ...l, purposes: { scope: 'listed', purposes: ['personalisation'] } }, d]],
    ['capabilities', (l, d) => [{ ...l, capabilities: { scope: 'listed', grants: [{ capability: 'room-open' }] } }, d]],
    // An entry that ends a second later than asked is not the one granted; nor is one with no expiry at all.
    [
      'expiry',
      (l, d) => [
        { ...l, expiresAt: vtaListedExpiry(new Date(Date.parse(l.expiresAt as string) + 1000).toISOString()) },
        d,
      ],
    ],
    [
      'expiry',
      (l, d) => [
        { ...l, expiresAt: vtaListedExpiry(new Date(Date.parse(l.expiresAt as string) - 1000).toISOString()) },
        d,
      ],
    ],
    ['expiry', (l, d) => [Object.fromEntries(Object.entries(l).filter(([name]) => name !== 'expiresAt')), d]],
  ])('CONTROL: the listed entry with its %s changed is named as lost', async (limit, change) => {
    const [listed, device] = change(recorded.listed, recorded.device)
    // Asked by subject too, so the entry is still found when the device is the member changed.
    const subject = recorded.listed.subject as string
    const found = await accessEntryReader(vtaListing(listed, device)).find({ subject, ...(device ? { deviceId } : {}) })
    const entry = (found as { entry: Parameters<typeof entryLimitLost>[0] }).entry
    expect(entryLimitLost(entry, scope)).toBe(limit)
    expect(entryKeptLimits(entry, scope)).toBe(false)
  })
})

describe('the entry a phone received on the local lab, after a real pairing', () => {
  const wire = recording.phoneWire.listed as {
    act: { contexts: string[] }
    expiresAt: string
    subject: string
    label: string
  }
  const device = {
    deviceId: 'dev-the-agent',
    consumerDid: wire.subject,
    consumerKind: { kind: 'service', serviceKind: 'aiAgent' },
  }
  // The grant that pairing sent: its 4 hours end inside the second the VTA lists.
  const choice = {
    name: wire.label,
    memoryContexts: [...wire.act.contexts],
    purposes: ['personalisation', 'taskExecution'],
    ownerPersonaDid: PERSONA,
  } as AgentConnectChoice

  it('carries the members of the lab recording, in the same shapes', () => {
    expect(Object.keys(wire).sort()).toEqual(Object.keys(recording.withMemory.listed).sort())
    expect(wire.expiresAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  })

  it.each([0, 1, 537, 999])('approved %d ms into a second, its entry kept every limit', async (ms) => {
    const approvedAt = Date.parse(wire.expiresAt) - TEMPORARY_GRANT_MS + ms
    const scope = aclScopeFor(choice, approvedAt)
    const found = await accessEntryReader(vtaListing(wire, device)).find({
      subject: wire.subject,
      deviceId: device.deviceId,
    })
    const entry = (found as { entry: Parameters<typeof entryLimitLost>[0] }).entry
    expect(entryLimitLost(entry, scope)).toBeUndefined()
    // CONTROL: the time `toISOString` gave for that approval, milliseconds and all, matches only on the whole second.
    const before = { ...scope, expiresAt: new Date(approvedAt + TEMPORARY_GRANT_MS).toISOString() }
    expect(entryLimitLost(entry, before)).toBe(ms === 0 ? undefined : 'expiry')
  })
})
