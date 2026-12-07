/**
 * What an agent says it runs on: the optional `host` member of its heartbeat at 1.1
 * (`keyring/agent/heartbeat/1.1`, `{ ..., host?: { product, model? } }`), as the plugin sends it (the daemon's
 * `--provider` and `--model`, or the MCP client's name). It is the agent's own statement, so Keyring shows it as one:
 * "It says it runs on <model> (<product>)." on the agent's details, and nowhere else.
 *
 * It is display only. Nothing in Keyring decides anything on it: not who the agent is, what it may do, whether it is
 * connected, or how it is named. An agent can say anything here, and a claim that is missing, empty or not a string
 * simply draws no line.
 *
 * The plugin already cleans and caps both strings (`product` at 40 characters, `model` at 60). Keyring does the same
 * again rather than trust that it did: it drops control, format (bidirectional and zero-width) and line-break
 * characters, turns any other white space into one space, trims, and cuts a string longer than its cap to the cap,
 * ending in "…". A string with nothing left is treated as absent.
 *
 * @module connected-agents/hostClaim
 */

/** What an agent says it runs on, cleaned: `product` is never empty, and `model` is absent rather than empty. */
export type HostClaim = { product: string; model?: string }

/** The longest `product` Keyring draws, in characters (the plugin's own cap). */
export const HOST_PRODUCT_MAX = 40
/** The longest `model` Keyring draws, in characters (the plugin's own cap). */
export const HOST_MODEL_MAX = 60
/** A string longer than this many UTF-16 units is cut before it is read, whatever it holds. */
const READ_LIMIT = 1024

/**
 * Characters never drawn: the C0, DEL and C1 controls, the soft hyphen, U+061C, U+180E, the zero-width characters and
 * the left-to-right and right-to-left marks, the bidirectional embeddings, overrides and isolates, the invisible
 * operators and the other format characters U+2060–U+206F, a lone surrogate (a cut can leave one), and U+FEFF. Written as code points so no invisible
 * character sits in this file.
 */
const DROPPED: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x061c, 0x061c],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0xd800, 0xdfff],
  [0xfeff, 0xfeff],
]

/** White space that becomes one space (tab, the line breaks and U+2028/U+2029 are in it, and are never kept). */
const SPACE = /\s+/gu

const dropped = (ch: string) => {
  const code = ch.codePointAt(0) as number
  return DROPPED.some(([from, to]) => code >= from && code <= to)
}

/**
 * One claim string as Keyring draws it: cleaned, then cut to `max` characters with "…" as the last. `undefined` when it
 * is not a string or nothing is left.
 */
export function cleanClaimText(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined
  // U+FEFF goes before the white space does: JavaScript counts it as white space, the plugin (Rust) does not.
  const spaced = raw
    .slice(0, READ_LIMIT)
    .replace(/\uFEFF/g, '')
    .replace(SPACE, ' ')
  const kept = [...spaced]
    .filter((ch) => !dropped(ch))
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim()
  if (kept === '') return undefined
  const chars = [...kept]
  if (chars.length <= max) return kept
  return `${chars
    .slice(0, max - 1)
    .join('')
    .trimEnd()}…`
}

/**
 * The claim a heartbeat's `host` member makes, cleaned, or `undefined` when it makes none Keyring can draw: not an
 * object, or a `product` with nothing left. A `model` with nothing left is left out and the product still drawn.
 */
export function readHostClaim(host: unknown): HostClaim | undefined {
  if (typeof host !== 'object' || host === null || Array.isArray(host)) return undefined
  const { product, model } = host as { product?: unknown; model?: unknown }
  const p = cleanClaimText(product, HOST_PRODUCT_MAX)
  if (!p) return undefined
  const m = cleanClaimText(model, HOST_MODEL_MAX)
  return m ? { product: p, model: m } : { product: p }
}
