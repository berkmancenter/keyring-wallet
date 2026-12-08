/**
 * A heartbeat's `capabilities` list, read strictly. A leaf module: `chat/control.ts` reads heartbeats with it and
 * `rooms/roomReadSwitch.ts` builds offers with `chat/control.ts`, so it lives in neither (an import cycle between those
 * two leaves one of them half-loaded).
 *
 * @module connected-agents/chat/capabilities
 */

const MAX_CAPABILITIES = 32
const MAX_CAPABILITY_LENGTH = 64

/**
 * A heartbeat's `capabilities`, read strictly: an array of short strings without white space, at most 32 kept. Anything
 * else is none.
 */
export function readCapabilities(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const kept: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_CAPABILITY_LENGTH) continue
    // eslint-disable-next-line no-control-regex
    if (/[\s\u0000-\u001f\u007f]/u.test(item) || kept.includes(item)) continue
    kept.push(item)
    if (kept.length >= MAX_CAPABILITIES) break
  }
  return kept
}
