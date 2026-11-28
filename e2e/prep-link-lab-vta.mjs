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
import { androidCaps, iosCaps } from "./lib/config.js";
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
import { completeOnboarding, unlockIfLocked } from "./lib/flows.js";
import { ADD_DOORS, agents } from "./lib/pages/agents.js";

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
  // The switch is off, so the My Agent tab is still the VTA's home. With no VTA yet it shows the link panel's doors at
  // once (scan, or "No code? Use your agent's address"); with one, Add is behind the switcher's chip.
  await tapTestId(driver, "MyAgent", 30000);
  let door;
  for (const key of ADD_DOORS)
    if (!door && (await existsTestId(driver, key, 1500))) door = key;
  if (door)
    console.log(`[prep] link panel already open (${door}): no Add needed`);
  else await agents.add(driver);
  const linked = await agents.linkTo(driver, { did, slug: "lab-fig", grant });
  console.log(`[prep] linked by ${linked?.path ?? JSON.stringify(linked)}`);
  await screenshot(driver, "prep-linked");
  printSuccess("prep-link-lab-vta");
} catch (err) {
  console.error(err);
  if (driver) await screenshot(driver, "prep-failed").catch(() => undefined);
  printFailure("prep-link-lab-vta");
  process.exitCode = 1;
} finally {
  if (driver) await driver.deleteSession().catch(() => undefined);
  stopAppium();
}
