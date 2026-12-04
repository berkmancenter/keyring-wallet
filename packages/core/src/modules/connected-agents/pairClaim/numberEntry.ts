/**
 * The pairing number as the person types it (bam-5 R8): spaces and hyphens are removed as they type, and the number
 * is sent only when it is exactly six digits, leading zeros kept. The terminal prints it as `004 217`, which pastes in.
 *
 * @module connected-agents/pairClaim/numberEntry
 */

/** The field's text with the spaces and hyphens a person types or pastes taken out. */
export function cleanNumberInput(typed: string): string {
  return typed.replace(/[\s-]/g, '')
}

/** The number to send, or undefined: anything that is not exactly six digits once cleaned is never sent. */
export function numberToSend(typed: string): string | undefined {
  const cleaned = cleanNumberInput(typed)
  return /^[0-9]{6}$/.test(cleaned) ? cleaned : undefined
}
