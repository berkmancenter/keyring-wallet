/**
 * The HCP demo script's Android driver (lib/hcpScript.mjs's interface): the lab emulator's installed Keyring Dev build,
 * through Appium's UiAutomator2 and adb, the way e2e/run-agent-connect-pair.mjs drives the pairing: the e2e harness's
 * session and testIDs (e2e/lib/driver.js), the developer switches (e2e/lib/flows.js), and the emulator's fingerprint
 * at the system's prompt (lib/fingerprint.mjs). Nothing in the product is skipped: the number is typed, Approve asks for
 * the biometric, and the fingerprint answers it.
 *
 * @module e2e/lab-agent-connect/drivers/hcpAndroid
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import { androidCaps } from "../../lib/config.js";
import { byTestId, createSession, ensureAppium, existsTestId, screenshot, sleep, tapTestId, waitForTestId } from "../../lib/driver.js";
import { restartApp, unlockIfLocked } from "../../lib/flows.js";
import { runPath } from "../../lib/runDir.js";
import { typeExact } from "../../lib/typeExact.js";
import { authWindowIn, pinCommands, touchCommands } from "../lib/fingerprint.mjs";

const PREFIX = "com.ariesbifold:id/";

/**
 * `{ serial, finger, pin, usePinAt }`: the emulator and its enrolled finger; with `pin` and `usePinAt`, the system's
 * prompt is answered with the device PIN first (lib/fingerprint.mjs, pinCommands), the finger only if it stays up.
 * The app id is E2E_APP_ID (lib/config.js), a `.dev` id.
 *
 * `session`: an Appium session already open on that emulator (e2e/run-classroom.mjs drives the same phone through
 * rooms too, and one device takes one session); then `prepare()` is not called, and `close()` leaves the session to
 * its owner. `ownerCheck(done, ms, needTouch)` is the biometric answer Approve uses, for another act that asks for the
 * owner (joining a room, adding an agent to one).
 */
export function createAndroidHcpDriver({ serial, finger = "1", pin = "", usePinAt = null, session = null }) {
  let d = session ?? undefined;
  const adb = (...args) => execFileSync("adb", ["-s", serial, ...args], { encoding: "utf8", timeout: 30000 });

  /** The visible text under the element with testID `key` (its own, else its descendants' joined), or null. */
  async function textOf(key, timeout = 500) {
    if (!(await existsTestId(d, key, timeout))) return null;
    const own = (await byTestId(d, key).getText().catch(() => "")) ?? "";
    if (own.trim()) return own.trim();
    const kids = await d.$$(`//*[@resource-id="${PREFIX}${key}"]//android.widget.TextView`);
    const texts = [];
    for (const k of kids) texts.push(((await k.getText().catch(() => "")) ?? "").trim());
    return texts.filter(Boolean).join(" ") || null;
  }

  async function typeInto(key, text) {
    await waitForTestId(d, key, 30000);
    return typeExact(byTestId(d, key), text);
  }

  /** Wait for the first of `keys` to show; resolve to it, or null after `ms`. */
  async function firstOf(keys, ms) {
    for (const until = Date.now() + ms; Date.now() < until; await sleep(500)) for (const k of keys) if (await existsTestId(d, k, 300)) return k;
    return null;
  }

  /** Touch the fingerprint at each system biometric prompt until `done()` or 90 s; resolve to how many touches. */
  // `needTouch`: the act must ask for the owner (Approve); otherwise `done()` ends the wait even with no prompt.
  async function answerBiometric(done, ms = 90000, needTouch = true) {
    let touched = 0;
    for (const until = Date.now() + ms; Date.now() < until; await sleep(1000)) {
      // The owner check first shows the app's own sheet (BiometricConfirmationModal, "Confirm with Biometrics"); its
      // Confirm raises the system's prompt, which the finger answers.
      if (await existsTestId(d, "ConfirmBiometric", 300)) {
        await tapTestId(d, "ConfirmBiometric", 5000);
        await sleep(1000);
        continue;
      }
      if (authWindowIn(adb("shell", "dumpsys", "window", "windows"))) {
        await sleep(2000);
        if (pin && usePinAt) {
          for (const c of pinCommands(serial, pin, usePinAt)) {
            execFileSync("adb", c, { timeout: 30000 });
            await sleep(1500);
          }
          await sleep(2000);
          if (!authWindowIn(adb("shell", "dumpsys", "window", "windows"))) {
            touched++;
            continue;
          }
        }
        const [touch, lift] = touchCommands(serial, finger);
        execFileSync("adb", touch, { timeout: 30000 });
        await sleep(800);
        execFileSync("adb", lift, { timeout: 30000 });
        touched++;
        await sleep(2000);
        continue;
      }
      if ((touched || !needTouch) && (await done())) break;
    }
    return touched;
  }

  let agentName = "";

  return {
    async prepare() {
      await ensureAppium();
      d = await createSession("android", { ...androidCaps(), "appium:fullReset": false, "appium:noReset": true, "appium:enforceAppInstall": false,
        // The HCP fields autofocus and none of their screens moves up for the keyboard, so it covers the field and its
        // button and UiAutomator cannot find them (the paste-link field, 2026-11-30). Hiding the keyboard by hand
        // presses Back and leaves the screen; Appium's own hidden keyboard for the session avoids both.
        "appium:hideKeyboard": true,
      });
      // noReset brings the running app forward on whatever screen it was left on (a rerun found the scanner): start fresh.
      await restartApp(d);
      await waitForTestId(d, "EnterPIN", 60000).catch(() => undefined);
      await unlockIfLocked(d);
      // Agent connect and the HCP lane are on in every build (2026-12-02): no Developer switch to turn on.
      await waitForTestId(d, "Contacts", 300000);
    },

    // The app asks for the name after the link (HcpConnectScreen takes the link as its route param, then HcpNameStep),
    // so the name is kept here and typed once the link is in.
    async startConnect(name) {
      agentName = name;
      await tapTestId(d, "MyAgent", 30000);
      // My Agent lists the paired agents (AiAgentsScreen's HcpLaneList); its one Connect opens the one scanner.
      await tapTestId(d, "AgentListConnect", 60000);
      await waitForTestId(d, "ConnectScan", 60000);
    },

    async pasteLink(link) {
      await tapTestId(d, "ConnectScanPaste", 30000);
      await typeInto("ConnectScanLink", link);
      await tapTestId(d, "ConnectScanLinkContinue", 30000);
      await typeInto("HcpConnectNameField", agentName);
      await tapTestId(d, "HcpConnectNameContinue", 30000);
    },

    async typeNumber(number) {
      // The field itself (ConnectNumberField) is a 1x1, opacity-0 input that is not in the accessibility tree: the
      // screen is told by ConnectNumber, a tap on the first cell focuses the field, and the digits go in as key events.
      const at = await firstOf(["ConnectNumber", "HcpApprove", "HcpConnectEnd", "ConnectFailure"], 90000);
      if (at !== "ConnectNumber") return { asked: false, at };
      if (!/^\d{4}$/.test(String(number))) throw new Error(`the match number is not four digits: ${number}`);
      await tapTestId(d, "ConnectNumberCell", 30000);
      await sleep(500);
      adb("shell", "input", "text", String(number));
      await sleep(800);
      await tapTestId(d, "ConnectNumberContinue", 30000);
      return { asked: true };
    },

    async readApprove() {
      const at = await firstOf(["HcpApprove", "HcpConnectEnd", "ConnectFailure"], 90000);
      if (at !== "HcpApprove") return { shown: false, text: at ? await textOf(at) : null };
      return { shown: true, text: await textOf("HcpApprove") };
    },

    async approve() {
      await tapTestId(d, "HcpApproveButton", 30000);
      const touches = await answerBiometric(async () => !(await existsTestId(d, "HcpApproveButton", 300)));
      return { touches };
    },

    async waitConnected() {
      const at = await firstOf(["ConnectConnected", "HcpConnectEnd", "ConnectFailure"], 240000);
      if (at !== "ConnectConnected") return { connected: false, at, text: at ? await textOf(at) : null };
      const text = await textOf("ConnectConnected");
      await d.back();
      return { connected: true, text };
    },

    async openAgent(name) {
      // The readers (HCP connections) are on Your profile, never in the AI agents list (12-05): open it from the AI
      // agents' row.
      if (!(await existsTestId(d, "YourProfile", 3000))) {
        if (!(await existsTestId(d, "AiAgentsYourProfile", 3000))) await tapTestId(d, "MyAgent", 30000);
        await tapTestId(d, "AiAgentsYourProfile", 30000);
        await waitForTestId(d, "YourProfile", 30000);
      }
      await waitForTestId(d, "HcpAgentRow", 60000);
      // A reader's row top is one accessible pressable (HcpAgentRowOpen in MemoryAccessRow), labelled
      // "<name>, <until when it can read>", so its texts are not nodes of their own: it is found by its testID and that
      // label. The name is this run's, so an earlier run's row never matches.
      const label = JSON.stringify(`${name},`);
      const openId = JSON.stringify(`${PREFIX}HcpAgentRowOpen`);
      // Earlier runs' rows show at once; this run's can come a moment later, so look for up to 30 s.
      // The row can be below the fold: earlier readers (an ended one too) and the notes come first (run 8 of the
      // classroom leg), so after a plain look it is scrolled into view.
      const row = `new UiSelector().resourceId(${openId}).descriptionStartsWith(${label})`;
      let open = [];
      for (const until = Date.now() + 30000; !open.length && Date.now() < until; await sleep(1000)) {
        open = await d.$$(`android=${row}`);
        if (!open.length) {
          await d.$(`android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(${row})`).catch(() => undefined);
          open = await d.$$(`android=${row}`);
        }
      }
      if (!open.length) throw new Error(`no agent row labelled "${name}, …"`);
      await open[0].click();
      await waitForTestId(d, "HcpAgentDetails", 30000);
    },

    async answersOn() {
      await waitForTestId(d, "HcpAnswersRow", 30000);
      await tapTestId(d, "HcpAnswersSwitch", 30000);
      await waitForTestId(d, "HcpAnswersSheet", 30000);
      await tapTestId(d, "HcpAnswersConfirm", 30000);
      // The change may ask for the owner (askOwner): answer a biometric prompt if one comes.
      await answerBiometric(async () => existsTestId(d, "HcpAnswersOutcome", 300), 30000, false);
      let outcome = null;
      let value = null;
      for (const until = Date.now() + 60000; Date.now() < until; await sleep(1000)) {
        outcome = (await textOf("HcpAnswersOutcome", 200)) ?? (await textOf("HcpAnswersRowOutcome", 200)) ?? outcome;
        const row = (await textOf("HcpAnswersRow", 500)) ?? "";
        const checked = await byTestId(d, "HcpAnswersSwitch").getAttribute("checked").catch(() => null);
        value = checked === "true" || /\bOn\b/.test(row) ? "On" : "Off";
        if (value === "On" || outcome) break;
      }
      // A refusal leaves the sheet up with its outcome: "Keep it off" closes it, back to the details.
      if (await existsTestId(d, "HcpAnswersKeep", 1000)) await tapTestId(d, "HcpAnswersKeep", 10000);
      return { value, outcome };
    },

    async addMemory(text) {
      await tapTestId(d, "HcpAgentDetailsNewMemory", 30000);
      await typeInto("HcpNewMemoryField", text);
      await tapTestId(d, "HcpNewMemorySave", 30000);
      // A saved memory closes the view (HcpNewMemoryView's onDone) with no outcome line; HcpNewMemoryOutcome shows only
      // when it was not saved, and the view stays up with it.
      const gone = async () => !(await existsTestId(d, "HcpNewMemoryField", 300));
      await answerBiometric(async () => (await existsTestId(d, "HcpNewMemoryOutcome", 300)) || gone(), 90000, false);
      if (await gone()) return { saved: true, outcome: null };
      let outcome = await textOf("HcpNewMemoryOutcome");
      for (const until = Date.now() + 30000; !/couldn't|refused|isn't|not/.test(outcome ?? "") && Date.now() < until; await sleep(1000))
        outcome = await textOf("HcpNewMemoryOutcome");
      if (!(await existsTestId(d, "HcpAgentDetails", 1000))) await d.back();
      return { saved: false, outcome };
    },

    async revoke() {
      await tapTestId(d, "HcpAgentDetailsRevoke", 30000);
      await waitForTestId(d, "HcpRevokeSheet", 30000);
      await tapTestId(d, "HcpRevokeConfirm", 30000);
      await answerBiometric(async () => !(await existsTestId(d, "HcpRevokeConfirm", 300)), 90000, false);
      return { outcome: await textOf("HcpRevokeOutcome", 2000) };
    },

    async toList() {
      for (let i = 0; i < 3 && !(await existsTestId(d, "YourProfile", 1000)); i++) await d.back();
      await waitForTestId(d, "YourProfile", 30000);
    },

    async noticeLine(name) {
      if (!name) return (await textOf("HcpNoticeLine", 200)) ?? (await textOf("HcpRevokeOutcome", 200));
      // On the list: the notice line naming this run's agent. HcpNoticeLine is one accessible view whose label is the
      // line ('Revoked. Telling "<name>"…', 'Revoked. "<name>" was told at …'), so it is found and read by that label.
      // (UiAutomator2's selector parser does not match an escaped quote, so the quoted name is checked here.)
      const sel = `new UiSelector().resourceId("${PREFIX}HcpNoticeLine").descriptionContains(${JSON.stringify(name)})`;
      // Below the fold on Your profile, under the notes and the reader's own row (classroom run 9): scrolled into view.
      let found = await d.$$(`android=${sel}`);
      if (!found.length) {
        await d.$(`android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(${sel})`).catch(() => undefined);
        found = await d.$$(`android=${sel}`);
      }
      for (const el of found) {
        const label = ((await el.getAttribute("content-desc").catch(() => "")) ?? "").trim();
        if (label.includes(`"${name}"`)) return label;
      }
      return null;
    },

    async whatItSaw() {
      if (await existsTestId(d, "HcpAgentDetailsWhatItSaw", 2000)) await tapTestId(d, "HcpAgentDetailsWhatItSaw", 10000);
      else await tapTestId(d, "HcpAgentRowWhatItSaw", 30000);
      const at = await firstOf(["HcpWhatItSawRows", "HcpWhatItSawSummary", "HcpWhatItSawEmpty", "HcpWhatItSawError"], 60000);
      const rows = [];
      for (const el of await d.$$(`android=new UiSelector().resourceId("${PREFIX}HcpWhatItSawRow")`)) {
        // Each row is one accessible view labelled with its line ("Told it was revoked, 11:38 pm").
        const own = ((await el.getText().catch(() => "")) ?? "").trim() || ((await el.getAttribute("content-desc").catch(() => "")) ?? "").trim();
        rows.push(own || "(row)");
      }
      // The summary's testID is on its card's background view; the text is the sibling drawn over it.
      const over = async () => {
        const els = await d.$$(`//*[@resource-id="${PREFIX}HcpWhatItSawSummary"]/following-sibling::android.widget.TextView[1]`);
        return els.length ? ((await els[0].getText().catch(() => "")) ?? "").trim() || null : null;
      };
      const r = {
        summary: (await textOf("HcpWhatItSawSummary")) ?? (await over()),
        rows,
        empty: at === "HcpWhatItSawEmpty",
        error: at === "HcpWhatItSawError" ? await textOf("HcpWhatItSawError") : null,
        shot: await this.shot("hcp-7-what-it-saw"),
      };
      await d.back();
      return r;
    },

    /** A screenshot; when the screen refuses one (a secure window, such as the system's biometric prompt), its page source. */
    async shot(label) {
      if (!d) return null;
      try {
        return await screenshot(d, label);
      } catch {
        const file = runPath(`${label}-android-${Date.now()}.xml`);
        writeFileSync(file, await d.getPageSource().catch(() => ""));
        return file;
      }
    },

    ownerCheck(done, ms = 90000, needTouch = true) {
      return answerBiometric(done, ms, needTouch);
    },

    async close() {
      if (session) return;
      await d?.deleteSession().catch(() => undefined);
    },
  };
}
