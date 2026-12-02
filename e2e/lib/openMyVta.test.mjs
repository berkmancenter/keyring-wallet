// node --test e2e/lib/openMyVta.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { openMyVta } from "./flows.js";
import { fakeDriver } from "./pages/testing/fakeDriver.mjs";

const quietly = async (fn) => {
  const log = console.log;
  console.log = () => undefined;
  try {
    return await fn();
  } finally {
    console.log = log;
  }
};

/** The tab bar, with the Settings stack's top screen: "root" (MyVtaRow on it) or "vta" (deep inside My VTA). */
const phone = (settingsTop) => {
  const d = fakeDriver({ screen: { MyAgent: {}, Settings: {}, Contacts: {} } });
  let top = settingsTop;
  // First tap from another tab shows Settings' stack as it was; a tap on the focused tab pops it to the root.
  let focused = false;
  d.onTap.Settings = (dd) => {
    if (focused) top = "root";
    focused = true;
    if (top === "root") dd.show("MyVtaRow");
    else dd.show("VtaLinkScanAgain");
  };
  d.onTap.MyVtaRow = (dd) => {
    top = "vta";
    dd.hide("MyVtaRow");
    dd.show("LinkYourAgentButton");
  };
  return d;
};

test("openMyVta from another tab, Settings at its root: Settings, then My VTA, and the row's screen is open", async () => {
  const d = phone("root");
  await quietly(() => openMyVta(d));
  assert.deepEqual(d.taps, ["Settings", "MyVtaRow"]);
  assert.equal(d.has("MyVtaRow"), false);
  assert.equal(d.has("LinkYourAgentButton"), true);
});

test("openMyVta with Settings' stack left deep in My VTA: a second Settings tap pops to the root, then My VTA", async () => {
  const d = phone("vta");
  await quietly(() => openMyVta(d, 5000));
  assert.deepEqual(d.taps, ["Settings", "Settings", "MyVtaRow"]);
});

test("openMyVta: a row that stays on screen after its tap is a failure that says so", async () => {
  const d = fakeDriver({ screen: { MyAgent: {}, Settings: {}, MyVtaRow: {} } });
  await assert.rejects(quietly(() => openMyVta(d, 600)), /tapped MyVtaRow, and Settings still shows it after 600 ms: My VTA did not open/);
  assert.deepEqual(d.taps, ["Settings", "MyVtaRow"]);
});
