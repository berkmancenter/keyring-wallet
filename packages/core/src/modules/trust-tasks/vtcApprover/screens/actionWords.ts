/**
 * What an action will do, for the approve screen: a plain sentence for the actions Keyring knows, and every field of
 * any action, exactly as sent. The screen always shows every field under the sentence, so the sentence can never hide
 * a part of the action.
 *
 * The fields each sentence names are the ones the community's own summary of that action names, at the same place in
 * its payload (vtc-service admin_actions/summary.rs, VTI 97fda9813).
 *
 * @module trust-tasks/vtcApprover/screens/actionWords
 */

const SPEC = 'https://trusttasks.org/spec'

/** The sentences Keyring has words for. */
export type ActionSentenceKey = 'actionMakeRole' | 'actionMoveRole' | 'actionRevoke' | 'actionRemoveAdmin'

type Known = { key: ActionSentenceKey; fields: Record<string, string> }

/** For each known action: its sentence, and where each of the sentence's words is in the payload (RFC 6901). */
const KNOWN: Record<string, Known> = {
  [`${SPEC}/acl/grant/0.2`]: { key: 'actionMakeRole', fields: { subject: '/entry/subject', role: '/entry/role' } },
  [`${SPEC}/acl/change-role/0.2`]: {
    key: 'actionMoveRole',
    fields: { subject: '/subject', fromRole: '/fromRole', toRole: '/toRole' },
  },
  [`${SPEC}/vtc/members/role/set/0.1`]: {
    key: 'actionMoveRole',
    fields: { subject: '/subject', fromRole: '/fromRole', toRole: '/toRole' },
  },
  [`${SPEC}/acl/revoke/0.2`]: { key: 'actionRevoke', fields: { subject: '/subject' } },
  [`${SPEC}/vtc/members/admin-remove/0.1`]: { key: 'actionRemoveAdmin', fields: { subject: '/did' } },
}

export type ActionSentence = { key: ActionSentenceKey; words: Record<string, string> }

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** The value at an RFC 6901 pointer, own members only. */
function at(payload: unknown, pointer: string): unknown {
  let value = payload
  for (const raw of pointer.split('/').slice(1)) {
    const name = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (!isObject(value) || !Object.prototype.hasOwnProperty.call(value, name)) return undefined
    value = value[name]
  }
  return value
}

/**
 * The sentence for an action Keyring knows, with the words it names. Nothing for any other action, or when a word it
 * names is not there as text: the screen then says Keyring can't describe it.
 */
export function describeAction(operation: { type: string; payload: unknown }): ActionSentence | undefined {
  if (!Object.prototype.hasOwnProperty.call(KNOWN, operation.type)) return undefined
  const { key, fields } = KNOWN[operation.type]
  const words: Record<string, string> = {}
  for (const [name, pointer] of Object.entries(fields)) {
    const value = at(operation.payload, pointer)
    if (typeof value !== 'string' || !value) return undefined
    words[name] = value
  }
  return { key, words }
}

/** One field of an action as the screen lists it: its place, and its value as text. */
export type ActionField = { path: string; value: string }

/**
 * Every field of a payload, depth first, in the order sent. A text is shown as it is; anything else as its JSON. An
 * empty object or list is a field of its own, so nothing sent is left out.
 */
export function actionFields(payload: unknown, path = ''): ActionField[] {
  if (Array.isArray(payload)) {
    if (!payload.length) return [{ path, value: '[]' }]
    return payload.flatMap((item, index) => actionFields(item, `${path}[${index}]`))
  }
  if (isObject(payload)) {
    const names = Object.keys(payload)
    if (!names.length) return [{ path, value: '{}' }]
    return names.flatMap((name) => actionFields(payload[name], path ? `${path}.${name}` : name))
  }
  return [{ path, value: typeof payload === 'string' ? payload : JSON.stringify(payload) }]
}
