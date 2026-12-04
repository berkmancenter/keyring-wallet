// node --test e2e/lib/freshInstall.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { mayRemoveStaleApp, removeStaleApp } from "./freshInstall.js";

const DEV = "asml.bkc.harvard.wallet.dev";

test("only an emulator's non-production app may be removed", () => {
  assert.equal(mayRemoveStaleApp({ udid: "emulator-5590", appId: DEV }), true);
  assert.equal(mayRemoveStaleApp({ udid: "emulator-5590", appId: "asml.bkc.harvard.wallet" }), false);
  assert.equal(mayRemoveStaleApp({ udid: "R5CT1234", appId: DEV }), false);
  assert.equal(mayRemoveStaleApp({ udid: undefined, appId: DEV }), false);
  assert.equal(mayRemoveStaleApp({ udid: "emulator-5590", appId: "" }), false);
});

test("an installed app is uninstalled; an absent one is left", () => {
  const calls = [];
  const exec = (file, args) => (calls.push(args.join(" ")), args.includes("list") ? `package:${DEV}\n` : "Success\n");
  assert.equal(removeStaleApp({ udid: "emulator-5590", appId: DEV }, exec), "removed");
  assert.deepEqual(calls, [`-s emulator-5590 shell pm list packages ${DEV}`, `-s emulator-5590 uninstall ${DEV}`]);

  const none = [];
  assert.equal(removeStaleApp({ udid: "emulator-5590", appId: DEV }, (f, a) => (none.push(a), "")), "absent");
  assert.equal(none.length, 1);
});

test("the dev id is not matched by a longer package name, and a refused target runs nothing", () => {
  const exec = () => `package:${DEV}.other\n`;
  assert.equal(removeStaleApp({ udid: "emulator-5590", appId: DEV }, exec), "absent");
  assert.equal(removeStaleApp({ udid: "emulator-5590", appId: "asml.bkc.harvard.wallet" }, () => assert.fail("ran")), "skipped");
});
