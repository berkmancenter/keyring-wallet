/**
 * Whether the offers poll asks every {@link OFFERS_IN_VIEW_POLL_MS} while Messages or the rooms list is on screen,
 * instead of its usual one or two minutes (useRoomOffersCount). Nothing pushes a room offer to a phone (no offers
 * signal at the pinned VTI), so an offer sent while the member sits on Messages showed only at the poll's next ask, up
 * to two minutes later (12-05, two reports: asks 68 to 134 s apart). A member waiting for an invite looks there. The
 * background cadence is unchanged, and so are the poll's floor (no ask within 10 s of the last) and its one timer; a
 * poll that failed still waits five minutes.
 *
 * Two values a release (an OTA included) sets, and nothing else, as for `offersOnMessagesSwitch.ts`:
 * - `on`: the release's choice.
 * - `remoteOff`: the release's kill. Set it to `true` and the poll keeps its usual cadence on every screen, for everyone
 *   at the next start, whatever `on` says, until a release sets it back.
 *
 * KILL RECIPE (no kill PR is kept open): branch from current main, set `remoteOff: true` below (one line), and publish
 * it by OTA. Both are Alberto's.
 *
 * Nothing is saved on the phone and nothing a person does changes either value; it is read at each scheduling, never
 * cached. It fails closed: anything but both values as booleans, `on` true and `remoteOff` false, reads as off.
 *
 * Tests flip the entries and must put them back.
 *
 * @module rooms/offersInViewSwitch
 */
export const ROOMS_OFFERS_IN_VIEW: { on: boolean; remoteOff: boolean } = {
  on: true,
  remoteOff: false,
}

/** Twenty seconds while Messages or the rooms list is on screen: one signed request per community each time. */
export const OFFERS_IN_VIEW_POLL_MS = 20_000

/** Whether the poll may ask at the in-view cadence now: switched on, and not turned off. */
export function isOffersInViewOn(): boolean {
  return ROOMS_OFFERS_IN_VIEW.on === true && ROOMS_OFFERS_IN_VIEW.remoteOff === false
}
