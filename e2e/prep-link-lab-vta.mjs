/**
 * The 7.11 walk's setup step: a fresh install onboarded and linked to a lab VTA, left installed for
 * run-agent-connect-walk.js with E2E_KEEP_STATE=1. The link uses the app's own path (agents.add, then agents.linkTo).
 * The grant is the lab owner's, by hand: the phone's temporary key is written to $GRANT_DIR/temp-did.txt, and the step
 * waits for $GRANT_DIR/granted, which the operator creates once the lab owner has granted that key.
 *
 * Usage: VTA_DID=did:webvh:… GRANT_DIR=/path PLATFORM=android node prep-link-lab-vta.mjs
 */
import "./lib/cli-guard.js";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { printFailure, printSuccess } from "./lib/banner.js";
import { removeStaleApp } from "./lib/freshInstall.js";
import { androidCaps, iosCaps, APP_ID } from "./lib/config.js";
import {
  createSession,
  ensureAppium,
  existsTestId,
  screenshot,
  sleep,
  stopAppium,
  tapTestId,
  waitForTestId,
} from "./lib/driver.js";
import {
  completeOnboarding,
  openMyVta,
  unlockIfLocked,
} from "./lib/flows.js";
import {
  ADD_DOORS,
  agents,
  answerOwnerCheck,
  readOwnerCode,
} from "./lib/pages/agents.js";

const platform = process.env.PLATFORM || "android";
const did = process.env.VTA_DID;
const grantDir = process.env.GRANT_DIR;
if (!did || !grantDir) throw new Error("VTA_DID and GRANT_DIR are required");
mkdirSync(grantDir, { recursive: true });

const grant = async (temp) => {
  writeFileSync(join(grantDir, "temp-did.txt"), `${temp}\n`);
  console.log(`[prep] GRANT-NEEDED ${temp}`);
  const by = Date.now() + 20 * 60000;
  while (Date.now() < by) {
    if (existsSync(join(grantDir, "granted"))) {
      console.log("[prep] granted");
      return;
    }
    await sleep(3000);
  }
  throw new Error("no grant within 20 minutes");
};

let driver;
try {
  // E2E_KEEP_APP=1 (set by the lab) stops Appium reinstalling over an older build of the same app id: start from none.
  if (platform === "android" && process.env.E2E_KEEP_STATE !== "1") {
    console.log(`[prep] stale ${APP_ID} on the emulator: ${removeStaleApp({ udid: process.env.ANDROID_UDID, appId: APP_ID })}`);
  }
  await ensureAppium();
  driver = await createSession(
    platform,
    platform === "android" ? androidCaps() : iosCaps(),
  );
  // An install already onboarded (E2E_KEEP_STATE=1 after an earlier attempt) is unlocked, not onboarded again.
  if (process.env.E2E_KEEP_STATE === "1") {
    await waitForTestId(driver, "EnterPIN", 120000).catch(() => undefined);
    await unlockIfLocked(driver);
    await waitForTestId(driver, "Contacts", 120000);
  } else {
    await completeOnboarding(driver, { firstName: "Walk", lastName: "Agent" });
  }
  await screenshot(driver, "prep-onboarded");
  // Agent connect is on in every build (2026-12-02), so the VTA's screens are under Settings, "My VTA" (§7.8), and the
  // My Agent tab opens AI agents. With no VTA yet My VTA shows the link panel's doors at once (scan, or "No code? Use
  // your agent's address"); with one, Add is behind the switcher's chip.
  await openMyVta(driver, 30000);
  // An earlier attempt that reached the owner code leaves the address path there, with the same code kept. A restart
  // shows the link panel first, and "Use your agent's address" then reopens step 2: resume it.
  if (
    !(await existsTestId(driver, "AgentCreateOwnerCode", 3000)) &&
    (await existsTestId(driver, "LinkByAddressButton", 3000))
  ) {
    await tapTestId(driver, "LinkByAddressButton", 15000);
  }
  // RESTART_ADDRESS=1: the VTA was re-created with a new DID, so step 2's saved address is stale. Go back to step 1
  // (the address input) and take the ordinary address path below with VTA_DID.
  if (
    process.env.RESTART_ADDRESS === "1" &&
    (await existsTestId(driver, "AgentCreateOwnerCode", 8000))
  ) {
    // One back, then wait: step 2 to step 1 is one back. Pressing again leaves the app (seen: three backs did).
    await driver.back();
    await existsTestId(driver, "AgentCreateAddressInput", 6000);
    console.log(
      `[prep] back at the address step: ${await existsTestId(driver, "AgentCreateAddressInput", 3000)}`,
    );
  }
  if (
    process.env.RESTART_ADDRESS !== "1" &&
    (await existsTestId(driver, "AgentCreateOwnerCode", 8000))
  ) {
    const temp = await readOwnerCode(driver);
    console.log(`[prep] resuming at the owner code`);
    await grant(temp);
    await tapTestId(driver, "AgentCreateConnect", 15000);
    // The owner code is guarded by the phone's lock: the emulator has a PIN (OWNER_PIN, set before the run), typed here.
    await answerOwnerCheck(driver, "connect", {
      pin: process.env.OWNER_PIN || "1111",
    });
    const by = Date.now() + 240000;
    while (
      Date.now() < by &&
      !(await existsTestId(driver, "AgentCreateReady", 2000))
    ) {
      if (await existsTestId(driver, "AgentCreateError", 500))
        throw new Error("the link failed at Connect (AgentCreateError)");
      if (await existsTestId(driver, "AgentCreateCheckAgain", 500))
        await tapTestId(driver, "AgentCreateCheckAgain", 5000).catch(
          () => undefined,
        );
      await sleep(1000);
    }
    await screenshot(driver, "prep-ready");
    await tapTestId(driver, "AgentCreateDone", 15000);
    console.log("[prep] linked by resuming the address path");
  } else {
    let door;
    for (const key of ADD_DOORS)
      if (!door && (await existsTestId(driver, key, 1500))) door = key;
    if (door)
      console.log(`[prep] link panel already open (${door}): no Add needed`);
    else await agents.add(driver);
    const linked = await agents.linkTo(driver, {
      did,
      slug: "lab-fig",
      grant,
      owner: (tag) =>
        answerOwnerCheck(driver, tag, { pin: process.env.OWNER_PIN || "1111" }),
    });
    console.log(`[prep] linked by ${linked?.path ?? JSON.stringify(linked)}`);
  }
  await screenshot(driver, "prep-linked");
  printSuccess("prep-link-lab-vta");
} catch (err) {
  console.error(err);
  if (driver) await screenshot(driver, "prep-failed").catch(() => undefined);
  printFailure("prep-link-lab-vta", err);
  process.exitCode = 1;
} finally {
  if (driver) await driver.deleteSession().catch(() => undefined);
  stopAppium();
}
