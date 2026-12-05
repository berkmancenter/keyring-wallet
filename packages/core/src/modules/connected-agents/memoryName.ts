/**
 * A memory's name as the person reads it.
 *
 * Until the agent's own memory was named with its name as typed (`ownMemoryName`), i18next's default escaping went
 * into the name stored on the VTA: an agent called "Maya's tutor" got a memory named "Maya&#39;s tutor&#39;s memory".
 * Those names stay on the VTA as they are (nothing here renames one); each is read back for display through
 * {@link displayMemoryName}, which undoes exactly what i18next's escape does.
 *
 * @module connected-agents/memoryName
 */

/** i18next's escape map (`_entityMap`, i18next 25), reversed: the six entities its default escaping writes. */
const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x2F;': '/',
}
const ENTITY = /&(?:amp|lt|gt|quot|#39|#x2F);/g

/**
 * A stored memory name as it is drawn: each of i18next's six entities back to its character, once. One pass, left to
 * right, never over what it wrote: "&amp;#39;" (an escaped "&#39;") reads "&#39;", not "'". A name with none is as it
 * was.
 */
export function displayMemoryName(name: string): string {
  return name.replace(ENTITY, (entity) => ENTITIES[entity] ?? entity)
}

/** {@link displayMemoryName} over a listing's names, by context id. */
export function displayMemoryNames(names: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(names).map(([id, name]) => [id, displayMemoryName(name)]))
}
