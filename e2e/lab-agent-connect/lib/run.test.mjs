// run.mjs itself, as a process: DRY=1 prints every step and runs none, and an unknown command is a usage error.
// Node built-ins only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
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

test("run.mjs refuses an unknown command, and a gate AVD is named as a refusal in a DRY print", () => {
  assert.equal(spawnSync(process.execPath, [run, "nuke"], { env: { PATH: process.env.PATH, DRY: "1" }, encoding: "utf8" }).status, 2);
  const r = spawnSync(process.execPath, [run], { env: { PATH: process.env.PATH, HOME: tmpdir(), DRY: "1", LAB_AVD: "Pixel_6_API_33" }, encoding: "utf8" });
  assert.match(r.stdout, /a run would refuse: the AVD Pixel_6_API_33 is one the e2e gate uses/);
});
