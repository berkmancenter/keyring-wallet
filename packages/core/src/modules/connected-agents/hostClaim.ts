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
 * again rather than trust that it did: it turns white space (line breaks included) into one space, then drops every
 * control, format, surrogate, private-use and unassigned character and the variation selectors, trims, and cuts a string longer than its cap to the cap,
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
 * Characters never drawn, by Unicode category: controls (Cc), format characters (Cf: the bidirectional controls, the
 * zero-width characters, U+FEFF, U+FFF9–FFFB, the tag characters U+E0000–E007F that can carry invisible text), private use (Co) and unassigned code points (Cn). The variation selectors (U+FE00–FE0F and
 * U+E0100–E01EF) are marks, not a C category, and are invisible too, so they are listed by range. An unassigned code
 * point is judged by the engine's own Unicode tables, so a character newer than them is dropped: a name may lose it,
 * never gain one. Written as escapes, so no invisible character sits in this file.
 */
const DROPPED = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu

/**
 * A lone surrogate (Cs), which a cut can leave. Tested on one code point at a time, never with `\p{Cs}` in the pattern
 * above: where a `u` pattern is compiled down (Babel), a surrogate range matches each half of every emoji.
 */
const LONE_SURROGATE = /^[\uD800-\uDFFF]$/

/** White space that becomes one space (tab, the line breaks and U+2028/U+2029 are in it, and are never kept). */
const SPACE = /\s+/gu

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
  const kept = [...spaced.replace(DROPPED, '')]
    .filter((ch) => !LONE_SURROGATE.test(ch))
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
