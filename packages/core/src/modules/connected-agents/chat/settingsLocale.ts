/**
 * The settings document's `locale` (`control-messages.json`, fb-P1e): a leaf, so the hooks can name the app's language
 * without importing the control.
 *
 * @module connected-agents/chat/settingsLocale
 */

/** Always one of these three. */
export type SettingsLocale = 'en' | 'fr' | 'pt-br'
export const SETTINGS_LOCALES: readonly SettingsLocale[] = ['en', 'fr', 'pt-br']
export const isSettingsLocale = (value: unknown): value is SettingsLocale =>
  typeof value === 'string' && (SETTINGS_LOCALES as readonly string[]).includes(value)

/** The app's language as the settings document names it: `fr…` is `fr`, `pt…` is `pt-br`, anything else `en`. */
export function settingsLocaleOf(language: string | undefined): SettingsLocale {
  const lower = (language ?? '').toLowerCase()
  if (lower.startsWith('fr')) return 'fr'
  if (lower.startsWith('pt')) return 'pt-br'
  return 'en'
}
