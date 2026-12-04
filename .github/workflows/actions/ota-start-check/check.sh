#!/bin/bash
# check.sh: inside the emulator (android-emulator-runner's script), install the APK that carries the new bundle, open
# it, and pass only when Keyring's first screen shows within 60 s with no crash. On a failure it leaves a screenshot,
# the screen's text and the log tail in $OUT for the run's artifact, and exits 1.
set -u
OUT="$RUNNER_TEMP/ota-start-check"
APK="$OUT/start-check.apk"
PKG=asml.bkc.harvard.wallet
mkdir -p "$OUT"
say() { echo "ota-start-check: $*"; }
fail() {
  echo "::error::OTA start check: $*"
  adb exec-out screencap -p > "$OUT/screen.png" 2>/dev/null
  adb logcat -d -t 2000 > "$OUT/logcat.txt" 2>/dev/null
  exit 1
}

adb logcat -c
adb install -r "$APK" > "$OUT/install.txt" 2>&1 || fail "the APK did not install ($(tail -1 "$OUT/install.txt"))"
started=$(date +%s)
adb shell am start -n "$PKG/.MainActivity" > /dev/null 2>&1 || fail "the app did not open"
say "opened at $(date -u +%T)"

for _ in $(seq 1 30); do
  sleep 2
  # A crash, in Java or in JS, ends the check at once.
  if adb logcat -d -s AndroidRuntime:E ReactNativeJS:E ReactNative:E HotUpdaterRecovery:E 2>/dev/null \
    | grep -qE 'FATAL EXCEPTION|JavascriptException|Unhandled JS Exception|Fatal Error'; then
    fail "the app crashed $(( $(date +%s) - started )) s after it opened"
  fi
  [ -n "$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')" ] || fail "the app's process ended $(( $(date +%s) - started )) s after it opened"
  adb shell rm -f /sdcard/w.xml > /dev/null 2>&1
  if adb shell uiautomator dump /sdcard/w.xml > /dev/null 2>&1 && adb pull /sdcard/w.xml "$OUT/screen.xml" > /dev/null 2>&1; then
    # A red error screen is React Native's own, drawn instead of the app.
    grep -qE 'RedBox|redbox|Unable to load script' "$OUT/screen.xml" && fail "the app showed React Native's error screen"
    # Keyring's first screen on a fresh install: "Welcome", with its Get Started button.
    if grep -qE 'GetStarted|text="Welcome"' "$OUT/screen.xml"; then
      say "first screen shown $(( $(date +%s) - started )) s after the app opened: PASS"
      adb exec-out screencap -p > "$OUT/screen.png" 2>/dev/null
      exit 0
    fi
  fi
done
fail "no first screen 60 s after the app opened"
