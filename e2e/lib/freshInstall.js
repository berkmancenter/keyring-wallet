// A lab run that keeps its app (E2E_KEEP_APP=1, so the session's end does not uninstall it) also tells Appium not to
// reinstall: an older build of the same app id already on the emulator then stays, and the run drives that build instead
// of the APK it was given (seen 2026-12-03: a "Menu" tab and no My VTA row from an APK that has both). So the step that
// starts a chain removes the app first. Emulators only, and never the production app id.
import { execFileSync } from "node:child_process";

import { PROD_BUNDLE } from "./prodGuard.js";

/** Whether the app may be removed before a run: an emulator's, not the production id. */
export function mayRemoveStaleApp({ udid, appId }) {
  return /^emulator-\d+$/.test(udid || "") && !!appId && appId !== PROD_BUNDLE;
}

/**
 * Uninstall `appId` from the emulator `udid` so the run installs its own APK. Returns "removed", "absent" or "skipped".
 * `exec(file, args)` runs a command and returns its stdout (throws on a non-zero exit).
 */
export function removeStaleApp({ udid, appId }, exec = (f, a) => execFileSync(f, a, { encoding: "utf8", timeout: 60000 })) {
  if (!mayRemoveStaleApp({ udid, appId })) return "skipped";
  const installed = exec("adb", ["-s", udid, "shell", "pm", "list", "packages", appId]).split("\n").some((l) => l.trim() === `package:${appId}`);
  if (!installed) return "absent";
  exec("adb", ["-s", udid, "uninstall", appId]);
  return "removed";
}
