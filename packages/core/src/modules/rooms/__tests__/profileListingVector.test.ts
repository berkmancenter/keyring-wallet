/**
 * The room profile's `recordMembers`, as Keyring reads it (`parseProfileRead`), against the agent-connect plugin's
 * `room-offer-1.2.json`: a listing that is not a list, or that holds any entry that is not a string, is void on both
 * sides, so Keyring and the agent never act on different listings of one room. Lists of strings Keyring reads as they
 * are; the plugin's own trimming and limits apply on its side to what Keyring sends (`control.test.ts`).
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { parseProfileRead } from '../real/wire'

type Case = { name: string; from: string; recordMembers?: unknown; expect: { recordMembers: string[] | null } }
const VECTOR: { cases: Case[] } = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'connected-agents', 'vectors', 'room-offer-1.2.json'), 'utf8')
)

const found = (recordMembers: unknown) => ({ status: 'found', profile: { recordMembers } })
const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((m) => typeof m === 'string')
const owner = VECTOR.cases.filter((c) => c.from === 'owner' && 'recordMembers' in c)

describe("the profile's listing against the plugin's room-offer-1.2 vector", () => {
  const notStringLists = owner.filter((c) => !isStringList(c.recordMembers))

  it('the vector has its three listings that are not lists of strings, each void on its side', () => {
    expect(notStringLists.map((c) => c.name)).toHaveLength(3)
    for (const c of notStringLists) expect(c.expect.recordMembers).toBeNull()
  })

  it.each(notStringLists.map((c) => [c.name, c] as const))('void here too: %s', (_name, c) => {
    expect(parseProfileRead(found(c.recordMembers)).listed).toEqual([])
  })

  it.each(owner.filter((c) => isStringList(c.recordMembers)).map((c) => [c.name, c] as const))(
    'control: a list of strings is read as it is: %s',
    (_name, c) => {
      expect(parseProfileRead(found(c.recordMembers)).listed).toEqual(c.recordMembers)
    }
  )
})
