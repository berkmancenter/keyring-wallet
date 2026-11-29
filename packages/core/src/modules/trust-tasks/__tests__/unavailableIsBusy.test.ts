/**
 * A client over a VTA's or a community's operation budget (VTI-TRN-029) is answered "busy, ask again soon": a
 * trust-task-error `unavailable`, "temporarily unavailable", `retryable: true`, with a `retryAfter` time
 * (vti-trust-task-server `spine.rs` step 3a''; on communities since VTI #2860, merged as 70a7616b3; a VTA at
 * VTI-Fig, bf35b6787, already answers so). Before this, Keyring dropped `retryable` and `retryAfter` when it read
 * the document, and showed it as "doesn't know why", or as a final refusal in the directory.
 *
 * The fixture is written from trust-tasks-rs 0.43's own types, the version 70a7616b3 locks: `TrustTask`'s members in
 * their order (`document.rs`), `ErrorPayload`'s (`error.rs`: `code`, `inResponseTo`, `message`, `retryable`,
 * `retryAfter`, an RFC 3339 time, never in `details`), the message `UNAVAILABLE_WIRE_MESSAGE`, and `retryable` true,
 * `StandardCode::Unavailable`'s default. It carries no proof: nothing here verifies one.
 */
import fixture from './fixtures/operation-budget-0.43/unavailable.json'
import { refusalRetryOf, isBusyRefusal } from '../module/refusalRetry'
import { vtaTaskRefusal } from '../module/VtaClient'
import { VtiRefusal, refusalOf } from '../module/vtiAgent'
import { plainError } from '../screens/plainError'

const LIST = 'https://trusttasks.org/spec/vtc/directory/entries/list/0.1'
/** The control: a refusal that is final, in the same framework version. */
const final = {
  ...fixture,
  payload: { code: 'taskFailed', message: 'the request conflicts with the record', retryable: false },
}
/**
 * The control the review asked for: `retryable: true` under another code. At 70a7616b3 upstream marks more than forty
 * codes retryable that want something done, not a wait; `stepUpRequired` is one. It must read exactly as it did.
 */
const retryableNotBusy = {
  ...fixture,
  payload: { code: 'stepUpRequired', message: 'this operation needs a fresh step-up', retryable: true },
}
/** The document as a DIDComm plaintext carries it, as `refusalOf` reads one. */
const asPlaintext = (doc: Record<string, unknown>) => ({ id: 'm-1', type: doc.type as string, body: doc })

describe('what a trust-task-error says about sending again', () => {
  it('reads retryable and retryAfter from the payload itself', () => {
    expect(refusalRetryOf(fixture.payload)).toEqual({ retryable: true, retryAfter: '2026-11-28T17:30:02Z' })
  })

  it('reads a final refusal as not retryable, and keeps no time it cannot parse', () => {
    expect(refusalRetryOf(final.payload)).toEqual({ retryable: false })
    expect(refusalRetryOf({ ...fixture.payload, retryAfter: 'soon' })).toEqual({ retryable: true })
    expect(refusalRetryOf(undefined)).toEqual({ retryable: false })
  })
})

describe.each([
  ['a VTA answering (VtaClient)', 'Errors.AgentBusy', (doc: Record<string, unknown>) => vtaTaskRefusal(doc, LIST)],
  [
    'a community answering over DIDComm (vtiAgent)',
    'Errors.CommunityBusy',
    (doc: Record<string, unknown>) => refusalOf(asPlaintext(doc) as never),
  ],
])('%s', (_who, busy, read) => {
  it('keeps the refusal retryable, with its time, and a person is told it is busy', () => {
    const refusal = read(fixture)
    expect(refusal).toBeInstanceOf(VtiRefusal)
    expect(refusal).toMatchObject({ code: 'unavailable', retryable: true, retryAfter: '2026-11-28T17:30:02Z' })
    expect(isBusyRefusal(refusal)).toBe(true)
    expect(plainError(refusal)).toMatchObject({ line: busy, retry: true })
  })

  it('the control: taskFailed, not retryable, stays a refusal that is not busy', () => {
    const refusal = read(final)
    expect(refusal).toMatchObject({ code: 'taskFailed', retryable: false })
    expect(refusal?.retryAfter).toBeUndefined()
    expect(isBusyRefusal(refusal)).toBe(false)
    expect(plainError(refusal).line).not.toBe(busy)
  })

  it('the control: retryable under another code is not busy, and reads as it did without the retry fields', () => {
    const refusal = read(retryableNotBusy)
    expect(refusal).toMatchObject({ code: 'stepUpRequired', retryable: true })
    expect(isBusyRefusal(refusal)).toBe(false)
    const without = new VtiRefusal('stepUpRequired', 'this operation needs a fresh step-up')
    expect(plainError(refusal)).toEqual(plainError(without))
    expect(plainError(refusal).line).not.toMatch(/Busy$/)
  })
})

describe('busy is read from the code alone, never retryable and never the words', () => {
  it('unavailable is busy even when it does not say retryable, and by its last segment when namespaced', () => {
    expect(isBusyRefusal(new VtiRefusal('unavailable', 'temporarily unavailable'))).toBe(true)
    expect(isBusyRefusal(new VtiRefusal('vtc/directory/entries/list:unavailable', 'x'))).toBe(true)
  })

  it('a refusal whose words mention unavailable, under another code, is not', () => {
    expect(isBusyRefusal(new VtiRefusal('notMember', 'temporarily unavailable to non-members'))).toBe(false)
    expect(isBusyRefusal(new Error('temporarily unavailable'))).toBe(false)
  })

  it('retryable alone is not busy', () => {
    for (const code of [
      'stepUpRequired',
      'versionConflict',
      'consentRequired',
      'matchCodeMismatch',
      'challengeExpired',
    ]) {
      expect(isBusyRefusal(new VtiRefusal(code, 'x', undefined, { retryable: true }))).toBe(false)
    }
  })

  it('a busy refusal says who is busy: a community by name, anyone else as the agent', () => {
    const said = (by?: 'community' | 'agent') =>
      plainError(new VtiRefusal('unavailable', 'temporarily unavailable', undefined, { retryable: true, by })).line
    expect(said('community')).toBe('Errors.CommunityBusy')
    expect(said('agent')).toBe('Errors.AgentBusy')
    expect(said()).toBe('Errors.AgentBusy')
  })
})
