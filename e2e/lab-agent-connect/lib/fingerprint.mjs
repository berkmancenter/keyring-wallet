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
