/**
 * Which screen the person is on, in the recent log a problem report carries
 * (Settings → Feedback), so a report can be read against a screen recording.
 *
 * NavContainer's onStateChange calls this. It writes one INFO line, `[Nav]
 * <Stack> › <Screen>`, only when the focused screen changes; a state change on
 * the same screen (params set, a tab's state filled in) writes nothing.
 *
 * Route NAMES only, never params: params carry links, keys, DIDs and names,
 * and these lines reach testers' problem reports.
 */
import type { NavigationState, PartialState } from '@react-navigation/native'

type AnyState = NavigationState | PartialState<NavigationState>

let lastLine: string | undefined

/** The focused screen as `<Stack> › <Screen>` (its navigator's own route name first), or undefined. */
export const focusedScreenLabel = (state: AnyState | undefined): string | undefined => {
  let parent: string | undefined
  let current = state
  for (;;) {
    const routes = current?.routes
    if (!routes?.length) return undefined
    const route = routes[Math.min(current?.index ?? routes.length - 1, routes.length - 1)]
    if (!route?.state?.routes?.length) return parent ? `${parent} › ${route.name}` : route.name
    parent = route.name
    current = route.state as AnyState
  }
}

/** NavContainer's onStateChange: log the focused screen when it changes. */
export const logScreenChange = (state: AnyState | undefined): void => {
  const label = focusedScreenLabel(state)
  if (!label || label === lastLine) return
  lastLine = label
  // eslint-disable-next-line no-console
  console.info(`[Nav] ${label}`)
}

/** For tests: forget the last screen logged. */
export const resetScreenLog = (): void => {
  lastLine = undefined
}
