/**
 * The emulator's fingerprint, answered the way the e2e gate answers it (e2e/gate/legs/signin.sh's watcher and
 * e2e/run-signin-member.mjs, step 4): when the system's biometric window is up, wait for it to animate in (a touch
 * before that is dropped: "Keyring couldn't confirm it's you"), touch the enrolled finger with `adb emu finger touch`,
 * then lift it with `adb emu finger remove`. Nothing in the app is changed or skipped: the prompt is the system's, and
 * the touch is the sensor's, as a person's finger would be.
 *
 * Emulators only. A physical phone's sensor cannot be touched from here, so a physical phone is an attended run.
 *
 * Pure: `authWindowIn` reads `adb shell dumpsys window windows`; `touchCommands` returns the adb argument lists.
 *
 * @module e2e/lab-agent-connect/lib/fingerprint
 */

/** The system's biometric or credential window in a `dumpsys window windows` text, or "" (run-signin-member's rule). */
export function authWindowIn(dumpsys) {
  const m = String(dumpsys ?? "").match(/Window\{[^}]*(BiometricPrompt|AuthContainer|ConfirmDeviceCredential|CredentialView|biometric)[^}]*\}/i);
  return m ? m[0] : "";
}

/** The adb argument lists for one touch of `finger` on `serial`: touch, then remove. */
export const touchCommands = (serial, finger) => [
  ["-s", serial, "emu", "finger", "touch", String(finger)],
  ["-s", serial, "emu", "finger", "remove", String(finger)],
];

/** A serial the fingerprint can be touched on: an emulator's. Anything else is a physical phone. */
export const isEmulatorSerial = (serial) => /^emulator-\d+$/.test(String(serial ?? ""));

/** Why this device cannot be automated: a physical phone stays an attended run (the work order's line). */
export function attendedOnly(serial) {
  return isEmulatorSerial(serial)
    ? null
    : `${serial || "no device"} is not an emulator: a physical phone's biometric is a person's, so it stays an attended run`;
}

/**
 * The adb argument lists that answer the system's owner prompt with the device PIN instead: tap its "Use PIN" button
 * at `at` ([x, y] on the lab AVD's 1080x2400 screen), type the PIN, press Enter. Why: on some cold boots of the lab
 * emulator the fingerprint is accepted (BiometricService onAuthenticated, addAuthToken) yet keystore2 still says
 * "matching auth token is expired" for the owner-confirm key (BIOMETRY_ANY_OR_DEVICE_PASSCODE, 5 s): the emulator's
 * fingerprint token does not carry the IDs the key was bound to on that boot, so Keyring shows "couldn't confirm it's
 * you" (lab runs r9 and three hand runs, 2026-12-01). The PIN's gatekeeper token always matches, and the owner-confirm
 * key allows it. The prompt is a secure window, so neither screencap nor UiAutomator sees the button: `at` was read off
 * the emulator's own screenshot (`adb emu screenrecord screenshot`). Only for prompts that allow the device
 * credential (Keyring's owner confirm); on a biometric-only prompt the same spot is its Cancel.
 */
export const pinCommands = (serial, pin, at) => [
  ["-s", serial, "shell", "input", "tap", String(at[0]), String(at[1])],
  ["-s", serial, "shell", "input", "text", String(pin)],
  ["-s", serial, "shell", "input", "keyevent", "66"],
];
