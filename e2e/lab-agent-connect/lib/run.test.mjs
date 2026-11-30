// run.mjs itself, as a process: DRY=1 prints every step and runs none, a refused check starts nothing, and an unknown
// command is a usage error.
// Node built-ins only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const run = join(here, "..", "run.mjs");

test("DRY=1 run.mjs prints every step and runs none (no lab home, no lock, no emulator)", () => {
  const home = join(tmpdir(), `lab-dry-home-${process.pid}-${Date.now()}`);
  const r = spawnSync(process.execPath, [run], { env: { PATH: process.env.PATH, HOME: home, DRY: "1" }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DRY: \d+ steps; nothing is run/);
  assert.match(r.stdout, /\[lab\] DRY: target local: /, "the committed config's target");
  for (const id of ["lock", "pin-vta", "pin-mediator", "mediator-up", "vta-up", "emulator-up", "emulator-down", "mediator-down"])
    assert.match(r.stdout, new RegExp(`\\] ${id}: `), id);
  assert.equal(existsSync(home), false, "a DRY run created nothing");
});

test("DRY=1 run.mjs down prints only the teardown", () => {
  const r = spawnSync(process.execPath, [run, "down"], { env: { PATH: process.env.PATH, HOME: tmpdir(), DRY: "1" }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\] emulator-down: /);
  assert.doesNotMatch(r.stdout, /\] mediator-up: /);
});

test("a real run whose checks refuse starts nothing, takes no lock, and records why (exit 1)", () => {
  // A fresh home under the system's temporary directory, as the DRY test's: no Android SDK there, so the tools check
  // refuses, before the lock and before anything starts.
  const home = mkdtempSync(join(tmpdir(), "lab-refuse-"));
  const env = { PATH: process.env.PATH, HOME: home, GATE_HOME: join(home, "gate"), ANDROID_HOME: join(home, "sdk") };
  const r = spawnSync(process.execPath, [run], { env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(existsSync(join(home, "gate", "run.lock.d")), false, "no lock taken");
  const runs = join(home, ".keyring-fleet", "lab-agent-connect", "runs");
  const [dir] = readdirSync(runs);
  const record = JSON.parse(readFileSync(join(runs, dir, "run.json"), "utf8"));
  const ids = record.steps.map((x) => x.id);
  assert.match(record.steps.find((x) => x.id === "tools").outcome, /^failed: .*no Android emulator/);
  for (const id of ["lock", "mediator-up", "emulator-up", "emulator-down"]) assert.equal(ids.includes(id), false, id);
});

test("run.mjs refuses an unknown command, and a gate AVD is named as a refusal in a DRY print", () => {
  assert.equal(spawnSync(process.execPath, [run, "nuke"], { env: { PATH: process.env.PATH, DRY: "1" }, encoding: "utf8" }).status, 2);
  const r = spawnSync(process.execPath, [run], { env: { PATH: process.env.PATH, HOME: tmpdir(), DRY: "1", LAB_AVD: "Pixel_6_API_33" }, encoding: "utf8" });
  assert.match(r.stdout, /a run would refuse: the AVD Pixel_6_API_33 is one the e2e gate uses/);
});
