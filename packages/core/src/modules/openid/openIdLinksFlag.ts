/**
 * The developer switch for OpenID links: an `openid-credential-offer://` offer (OID4VCI) or an OpenID4VP presentation
 * request, opened from the scanner or a deep link. Off by default, in every build.
 *
 * The app registers Credo's `openid4vc` module (holder only), which does nothing until it is called. These screens
 * have never run in Keyring, and once called they make HTTPS requests to whatever issuer or verifier the link names.
 * So the link is still routed to the OpenID screen as before, and while this is off that screen stops before any Credo
 * call (`hooks/openid.tsx`) and shows its error, as it did when the module was missing. Keyring's own links (a VTI
 * invitation offer among them) are routed before the OpenID ones and never reach this.
 *
 * A module-level switch, like `d63Flag`: the Developer screen's row sets it.
 *
 * @module openid/openIdLinksFlag
 */

let openIdLinksEnabled = false

/** The error an OpenID link ends in while the switch is off: no Credo call, no network. */
export const OPENID_LINKS_OFF = 'OpenID offers and presentation requests are off (Developer options).'

/** Turn OpenID links on or off (developer setting). */
export function setOpenIdLinksEnabled(enabled: boolean): void {
  openIdLinksEnabled = enabled
}

/** Whether OpenID links are on. */
export function isOpenIdLinksEnabled(): boolean {
  return openIdLinksEnabled
}
