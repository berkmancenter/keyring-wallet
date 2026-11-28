/**
 * The directory client: each request goes to the community as the persona the phone joined it with, over the session
 * it already has (the same `communityTask` the rooms use). `card/show` and `card/update` are "being the member: the
 * signer's own active membership" (vtc-service-v0.12.0 `trust_tasks/directory_tasks.rs`), which that session is.
 *
 * @module directory/directoryService
 */
import { refusalCode } from '../rooms/real/wire'
import { isBusyRefusal } from '../trust-tasks/module/refusalRetry'
import type { OperationStatus } from '../rooms/types'

import {
  DirectoryConflict,
  DirectoryRefused,
  NAME_FIELD,
  PICTURE_FIELD,
  type CardField,
  type CardPicture,
  type DirectoryOperation,
  type DirectoryService,
  type MemberCard,
  type MemberPage,
  type MyCard,
  type PhotoAudience,
} from './types'
import {
  DIRECTORY_TASK,
  MEMBERS_PAGE,
  entryFields,
  parseCard,
  parseEntries,
  parseFields,
  parseMemberCard,
  parsePicture,
  parseQueryName,
  parseUploaded,
  queryEntryId,
  queryFields,
  uploadPayload,
} from './wire'

export interface DirectoryBackend {
  /** Send a Trust Task to a community as this phone's persona for it; resolves with the response payload. */
  communityTask(communityDid: string, type: string, payload: Record<string, unknown>): Promise<unknown>
}

/** The longest name a card holds, in characters (`displayName`, VTC `directory/fields.rs`). */
export const CARD_NAME_MAX = 64

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export class AgentDirectoryService implements DirectoryService {
  /** The members-list version each community last answered, so a page after the first goes at that one. */
  private readonly listVersion = new Map<string, string>()
  /** The `query` version each community last answered a card by DID at, so the next card goes at that one. */
  private readonly queryVersion = new Map<string, string>()

  public constructor(private readonly backend: DirectoryBackend) {}

  /**
   * A page of the members list, at the version this community last answered, else 0.2, stepping to the other on a
   * refusal of the version.
   *
   * @versionLadder vtc/directory/entries/list
   */
  public async listMembers(communityDid: string, cursor?: string): Promise<MemberPage> {
    const payload = { limit: MEMBERS_PAGE, ...(cursor ? { cursor } : {}) }
    const first = this.listVersion.get(communityDid) ?? DIRECTORY_TASK.entriesList02
    let type: string = first
    let answer: unknown
    try {
      answer = await this.ask('listMembers', communityDid, type, payload)
    } catch (e) {
      // A community serves one of the two (0.16: 0.2 only; 0.12: 0.1 only). The other is asked once.
      if (!(e instanceof DirectoryRefused) || (e.code !== 'unsupportedType' && e.code !== 'unsupportedVersion')) throw e
      type = first === DIRECTORY_TASK.entriesList02 ? DIRECTORY_TASK.entriesList : DIRECTORY_TASK.entriesList02
      answer = await this.ask('listMembers', communityDid, type, payload)
    }
    this.listVersion.set(communityDid, type)
    return parseEntries(answer)
  }

  public async showMyCard(communityDid: string): Promise<MyCard> {
    const card = parseCard(await this.ask('showMyCard', communityDid, DIRECTORY_TASK.cardShow, {}))
    if (!card) throw new Error(`${communityDid} answered for this member's card with something else`)
    return card
  }

  public async cardFields(communityDid: string, card: MyCard): Promise<CardField[]> {
    return parseFields(await this.ask('showMyCard', communityDid, DIRECTORY_TASK.fieldsList, {}), card)
  }

  public async setMyName(communityDid: string, name: string, expectedRevision: number): Promise<MyCard> {
    const tidy = Array.from(name.replace(/\s+/g, ' ').trim()).slice(0, CARD_NAME_MAX).join('').trim()
    if (!tidy) throw new DirectoryRefused('updateMyCard', 'valueInvalid', false, 'a name is needed')
    return this.updateCard(communityDid, { values: { [NAME_FIELD]: tidy }, expectedRevision })
  }

  public async lookupName(communityDid: string, memberDid: string): Promise<string | undefined> {
    try {
      // `fields` narrows the answer to the name: nothing else about the member is asked for or kept.
      return parseQueryName(
        // version-pinned: a name, kept a week (names.ts), so not 0.2's entry; 0.1 is served beside 0.2 (VTI #2827)
        await this.ask('lookupName', communityDid, DIRECTORY_TASK.query, { subject: memberDid, fields: NAME_FIELD }),
        memberDid
      )
    } catch (e) {
      // "No such member" and "not shown to you" are one answer by design: either way there is no name to show.
      if (e instanceof DirectoryRefused && e.code === 'notFound') return undefined
      throw e
    }
  }

  public async showMember(communityDid: string, entryId: string): Promise<MemberCard | undefined> {
    return this.memberCard(communityDid, DIRECTORY_TASK.entriesShow, { entryId }, (p) => entryFields(p, entryId))
  }

  /**
   * At the version this community last answered, else 0.2, stepping to the other on a refusal of the version. A 0.2
   * answer names the member's entry, which the card carries; 0.1 names none.
   *
   * @versionLadder vtc/directory/query
   */
  public async memberCardByDid(communityDid: string, memberDid: string): Promise<MemberCard | undefined> {
    // No `fields` hint: the whole card, as the community projects it for this member.
    const payload = { subject: memberDid }
    const first = this.queryVersion.get(communityDid) ?? DIRECTORY_TASK.query02
    let type: string = first
    let answer: unknown
    try {
      answer = await this.queryCard(communityDid, type, payload)
    } catch (e) {
      // A community before 0.2 refuses it; the other version is asked once.
      if (!(e instanceof DirectoryRefused) || (e.code !== 'unsupportedType' && e.code !== 'unsupportedVersion')) throw e
      type = first === DIRECTORY_TASK.query02 ? DIRECTORY_TASK.query : DIRECTORY_TASK.query02
      answer = await this.queryCard(communityDid, type, payload)
    }
    // Kept for the run: a community that upgrades to 0.2 while the app runs is asked 0.1, which it still serves, until
    // the next start, and its authors' cards show no badges till then.
    this.queryVersion.set(communityDid, type)
    const card = await this.cardOf(communityDid, queryFields(answer, memberDid))
    const entryId = type === DIRECTORY_TASK.query02 ? queryEntryId(answer, memberDid) : undefined
    return card && entryId ? { ...card, entryId } : card
  }

  /**
   * A `query` answer at `type`; undefined for "no such member" and "not shown to you", one answer by design.
   *
   * `notFound` is an answer, never a reason to step down a version: at 0.2 it can mean the member is withheld from
   * this caller, and asking 0.1 then would ask an older version for what the newer one refused.
   */
  private async queryCard(communityDid: string, type: string, payload: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.ask('showMember', communityDid, type, payload)
    } catch (e) {
      if (e instanceof DirectoryRefused && e.code === 'notFound') return undefined
      throw e
    }
  }

  public async showPicture(communityDid: string, entryId: string, picture: CardPicture): Promise<string | undefined> {
    let answer: unknown
    try {
      // `sha256` names the picture this card showed: if the card holds another by now, the answer is `notFound`.
      answer = await this.ask('showPicture', communityDid, DIRECTORY_TASK.imagesGet, {
        entryId,
        field: PICTURE_FIELD,
        sha256: picture.sha256,
      })
    } catch (e) {
      // Not shown to you, gone, or a community before pictures: no picture, all the same.
      if (e instanceof DirectoryRefused && ['notFound', 'unsupportedType', 'unsupportedVersion'].includes(e.code))
        return undefined
      throw e
    }
    return parsePicture(answer, picture)
  }

  public async setMyPicture(
    communityDid: string,
    photo: string,
    audience: PhotoAudience,
    expectedRevision: number
  ): Promise<MyCard> {
    const payload = uploadPayload(photo)
    if (!payload) throw new DirectoryRefused('updateMyCard', 'valueInvalid', false, 'not a photo a card can hold')
    // The community re-encodes it and keeps only its own copy; an upload no card takes up is erased within a day.
    const uploaded = parseUploaded(await this.ask('updateMyCard', communityDid, DIRECTORY_TASK.imagesUpload, payload))
    if (!uploaded) throw new Error(`${communityDid} answered the photo upload with something else`)
    return this.updateCard(communityDid, {
      values: { [PICTURE_FIELD]: uploaded },
      visibility: { [PICTURE_FIELD]: audience },
      expectedRevision,
    })
  }

  public async removeMyPicture(communityDid: string, expectedRevision: number): Promise<MyCard> {
    // `null` clears the value, and returns who sees it to the field's default; a picture no card holds is erased.
    return this.updateCard(communityDid, {
      values: { [PICTURE_FIELD]: null },
      visibility: { [PICTURE_FIELD]: null },
      expectedRevision,
    })
  }

  /** A `card/update` at the revision read; `superseded` is the card having moved on. */
  private async updateCard(communityDid: string, payload: Record<string, unknown>): Promise<MyCard> {
    let answer: unknown
    try {
      answer = await this.ask('updateMyCard', communityDid, DIRECTORY_TASK.cardUpdate, payload)
    } catch (e) {
      if (e instanceof DirectoryRefused && e.code === 'superseded') throw new DirectoryConflict(communityDid)
      throw e
    }
    const card = parseCard(answer)
    if (!card) throw new Error(`${communityDid} answered the card update with something else`)
    return card
  }

  /** A card read one way or the other, labelled by the community's fields; `notFound` is no card to show. */
  private async memberCard(
    communityDid: string,
    type: string,
    payload: Record<string, unknown>,
    fieldsOf: (answer: unknown) => Record<string, unknown> | undefined
  ): Promise<MemberCard | undefined> {
    let fields: Record<string, unknown> | undefined
    try {
      fields = fieldsOf(await this.ask('showMember', communityDid, type, payload))
    } catch (e) {
      // "No such member" and "not shown to you" are one answer by design.
      if (e instanceof DirectoryRefused && e.code === 'notFound') return undefined
      throw e
    }
    return this.cardOf(communityDid, fields)
  }

  /** A card from a member's projected fields, labelled by the community's field definitions. */
  private async cardOf(communityDid: string, fields: Record<string, unknown> | undefined) {
    if (!fields) return undefined
    const definitions = parseFields(await this.ask('showMember', communityDid, DIRECTORY_TASK.fieldsList, {}))
    return parseMemberCard(fields, definitions)
  }

  /** A request to the community; its refusal reported by the task's own code. */
  private async ask(
    operation: DirectoryOperation,
    communityDid: string,
    type: string,
    payload: Record<string, unknown>
  ): Promise<unknown> {
    try {
      return await this.backend.communityTask(communityDid, type, payload)
    } catch (e) {
      const code = refusalCode(e)
      // Worth asking again: the directory's own `rateLimited`, or a community over its operation budget
      // (`unavailable`, marked retryable; refusalRetry.ts), which is busy, not refusing.
      if (code) throw new DirectoryRefused(operation, code, code === 'rateLimited' || isBusyRefusal(e), message(e))
      throw e
    }
  }
}

/**
 * What a screen shows when a directory read or write failed: a community that does not serve the directory, a
 * phone that is no longer a member, a phone with no identity it can sign in as there (nothing was asked of the
 * community: IN-517 read this as "didn't answer"), or a community that did not answer (including a rate refusal:
 * try again later).
 */
export function directoryStatusOf(error: unknown): OperationStatus {
  // sharedIdentity's VtiNoIdentity, read by its name so the directory does not import the identity stores.
  if (error instanceof Error && error.name === 'VtiNoIdentity')
    return { status: 'unavailable', reason: 'noIdentity', detail: error.message }
  // Its keys not on the phone yet: nothing was asked either, and the agent's next connection fixes it.
  if (error instanceof Error && error.name === 'VtiKeysNotHeld')
    return { status: 'unavailable', reason: 'keysNotHeld', detail: error.message }
  if (error instanceof DirectoryRefused) {
    if (error.code === 'unsupportedType' || error.code === 'unsupportedVersion')
      return { status: 'unavailable', reason: 'communityDoesNotServe', detail: error.message }
    if (error.code === 'notMember') return { status: 'unavailable', reason: 'noRight', detail: error.message }
  }
  return { status: 'unavailable', reason: 'communityUnreachable', detail: message(error) }
}
